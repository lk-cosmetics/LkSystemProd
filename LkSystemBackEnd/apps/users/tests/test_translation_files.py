"""
Every French catalogue is complete and its compiled ``.mo`` matches the ``.po``.

Catches a message added in the code but not translated, a ``fuzzy`` entry
(ignored by gettext, so shown in English), and a ``.po`` edited without
running ``compilemessages``.

Run with::

    python manage.py test apps.users.tests.test_translation_files
"""

import ast
import gettext
from pathlib import Path

from django.conf import settings
from django.test import SimpleTestCase

BACKEND = Path(settings.BASE_DIR)


def _po_files():
    return sorted(
        p for p in BACKEND.glob('**/locale/fr/LC_MESSAGES/django.po')
        if 'site-packages' not in p.parts
    )


def _unquote(line: str) -> str:
    return ast.literal_eval(line)


def _parse_po(path: Path):
    """Entries as dicts: flags, msgctxt, msgid, msgid_plural, msgstr {index: text}."""
    entries, entry, field = [], {}, None

    def next_entry():
        nonlocal entry
        if 'msgid' in entry:
            entries.append(entry)
            entry = {}

    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.strip()
        if not line or (line.startswith('#') and not line.startswith('#,')):
            continue
        if line.startswith('#,'):
            next_entry()
            entry['flags'], field = line[2:], None
        elif line.startswith('msgctxt '):
            next_entry()
            entry['msgctxt'], field = _unquote(line[8:]), 'msgctxt'
        elif line.startswith('msgid_plural '):
            entry['msgid_plural'], field = _unquote(line[13:]), 'msgid_plural'
        elif line.startswith('msgid '):
            next_entry()
            entry['msgid'], field = _unquote(line[6:]), 'msgid'
        elif line.startswith('msgstr['):
            index = int(line[7:line.index(']')])
            entry.setdefault('msgstr', {})[index] = _unquote(line[line.index(']') + 2:])
            field = ('msgstr', index)
        elif line.startswith('msgstr '):
            entry.setdefault('msgstr', {})[0] = _unquote(line[7:])
            field = ('msgstr', 0)
        elif line.startswith('"'):
            if isinstance(field, tuple):
                entry['msgstr'][field[1]] += _unquote(line)
            else:
                entry[field] += _unquote(line)
    next_entry()
    return [e for e in entries if e['msgid'] != '']  # skip the header


class TranslationFilesTests(SimpleTestCase):
    def test_catalogues_exist(self):
        # Sanity: the glob finds the app catalogues (empty would hide problems).
        self.assertTrue(_po_files(), 'no French catalogue found')

    def test_every_message_is_translated_and_compiled(self):
        for po in _po_files():
            with self.subTest(catalogue=str(po.relative_to(BACKEND))):
                mo = po.with_suffix('.mo')
                self.assertTrue(mo.exists(), f'{mo} is missing: run compilemessages')
                with mo.open('rb') as handle:
                    catalog = gettext.GNUTranslations(handle)._catalog

                for entry in _parse_po(po):
                    label = entry['msgid'][:60]
                    self.assertNotIn('fuzzy', entry.get('flags', ''), f'fuzzy entry: {label!r}')
                    strings = entry.get('msgstr', {})
                    self.assertTrue(strings and all(s.strip() for s in strings.values()),
                                    f'untranslated: {label!r}')
                    key = entry['msgid']
                    if 'msgctxt' in entry:
                        key = f"{entry['msgctxt']}\x04{key}"
                    if 'msgid_plural' in entry:
                        for index, text in strings.items():
                            self.assertEqual(catalog.get((key, index)), text,
                                             f'.mo out of date for {label!r}: run compilemessages')
                    else:
                        self.assertEqual(catalog.get(key), strings[0],
                                         f'.mo out of date for {label!r}: run compilemessages')
