#!/bin/bash
set -e

# Resolve connection details with safe defaults
POSTGRES_HOST="${POSTGRES_HOST:-db}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
REDIS_HOST="${REDIS_HOST:-redis}"
REDIS_PORT="${REDIS_PORT:-6379}"

# Wait for PostgreSQL to be ready
echo "Waiting for PostgreSQL at ${POSTGRES_HOST}:${POSTGRES_PORT}..."
until nc -z "$POSTGRES_HOST" "$POSTGRES_PORT"; do
    echo "  PostgreSQL not ready — retrying in 1s..."
    sleep 1
done
echo "PostgreSQL is ready!"

# Wait for Redis to be ready
echo "Waiting for Redis at ${REDIS_HOST}:${REDIS_PORT}..."
until nc -z "$REDIS_HOST" "$REDIS_PORT"; do
    echo "  Redis not ready — retrying in 1s..."
    sleep 1
done
echo "Redis is ready!"

RUN_STARTUP_TASKS=${RUN_STARTUP_TASKS:-True}
if [ "$RUN_STARTUP_TASKS" = "True" ] || [ "$RUN_STARTUP_TASKS" = "true" ]; then
    # Run migrations
    echo "Running migrations..."
    python manage.py migrate --noinput

    # Collect static files. Non-fatal on purpose: the REST API and the "/"
    # health endpoint do not depend on collected static, so a static glitch
    # (e.g. a permission/disk issue on the persisted static volume during a
    # container recreate) must NOT abort the container and fail the whole
    # deploy. We also drop --clear to avoid a delete-permission failure on the
    # already-populated static volume.
    echo "Collecting static files..."
    python manage.py collectstatic --noinput \
        || echo "WARNING: collectstatic failed — continuing so the app can serve (static assets may be stale)."

    # Auto-create default SUPERADMIN if no superuser exists
    AUTO_CREATE_DEFAULT_ADMIN=${AUTO_CREATE_DEFAULT_ADMIN:-True}
    if [ "$AUTO_CREATE_DEFAULT_ADMIN" = "True" ] || [ "$AUTO_CREATE_DEFAULT_ADMIN" = "true" ]; then
        echo "Checking for existing superadmin..."
        python manage.py shell <<'PYCODE'
from apps.users.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
import os
import re

matricule = os.getenv('DEFAULT_ADMIN_MATRICULE', 'SUPERADMIN-0001').upper()
email = os.getenv('DEFAULT_ADMIN_EMAIL', 'superadmin@lksystem.local')
password = os.getenv('DEFAULT_ADMIN_PASSWORD', '')
first_name = os.getenv('DEFAULT_ADMIN_FIRST_NAME', 'Super')
last_name = os.getenv('DEFAULT_ADMIN_LAST_NAME', 'Admin')

# The repository is public: any password written in its docs or env examples
# (ChangeMe123!, change-this-admin-password, ...) is known to everyone.
normalized = re.sub(r'[^a-z0-9]', '', password.lower())
is_placeholder = normalized.startswith(('changeme', 'changethis'))
problems = []
if password and not is_placeholder:
    try:
        validate_password(password)
    except ValidationError as exc:
        problems = list(exc.messages)

if User.objects.filter(is_superuser=True).exists():
    print('Superadmin already exists. Skipping default admin creation.')
elif not password or is_placeholder or problems:
    # Never create a superadmin with an empty, documented or weak password.
    print('WARNING: no superadmin exists and DEFAULT_ADMIN_PASSWORD is unset, a '
          'documented example or too weak. Not creating one. Set a strong '
          'DEFAULT_ADMIN_PASSWORD, or run: python manage.py createsuperuser')
    for problem in problems:
        print(f'  - {problem}')
else:
    user = User.objects.create_superuser(
        matricule=matricule,
        email=email,
        password=password,
        first_name=first_name,
        last_name=last_name,
    )
    print(f'Default SUPERADMIN created: {user.matricule}')
PYCODE
    fi

    # Seed RBAC permissions and system roles
    echo "Seeding RBAC permissions and roles..."
    python manage.py seed_rbac
else
    echo "Skipping startup database/static tasks for this process."
fi

# Execute the main command
exec "$@"
