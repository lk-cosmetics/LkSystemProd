"""Client utility helpers shared by POS, WooCommerce import, and APIs."""

from __future__ import annotations


def normalize_tunisian_phone(value: str | None) -> str:
    """Return a stable 8-digit Tunisian phone key when possible.

    Examples:
      +21624512995 -> 24512995
      0021624512995 -> 24512995
      24512995 -> 24512995
    """
    digits = ''.join(ch for ch in str(value or '') if ch.isdigit())
    if digits.startswith('00216') and len(digits) >= 13:
        digits = digits[5:]
    elif digits.startswith('216') and len(digits) >= 11:
        digits = digits[3:]
    if len(digits) > 8:
        digits = digits[-8:]
    return digits


def phone_identity_key(value: str | None) -> str:
    """Return the normalized phone only when it can identify a customer.

    A well-formed Tunisian number has 8 digits and starts with 2, 3, 4, 5, 7
    or 9. Placeholders typed at checkout ('0', '00000000', '12345678') or
    truncated foreign numbers must never merge two customers into one client.
    """
    key = normalize_tunisian_phone(value)
    return key if len(key) == 8 and key[0] in '234579' else ''
