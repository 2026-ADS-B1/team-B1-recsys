"""Password hashing (hashlib.scrypt) and HMAC-signed session tokens (US6.11 / #187)."""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32
_SALT_BYTES = 16

# Per-process fallback when SESSION_SECRET is not configured in the environment.
_DEFAULT_SESSION_SECRET = secrets.token_hex(32)


def _session_secret() -> bytes:
    secret = os.getenv("SESSION_SECRET", "").strip() or _DEFAULT_SESSION_SECRET
    return secret.encode("utf-8")


def hash_password(password: str) -> str:
    """Hash `password` with a random 16-byte salt using hashlib.scrypt."""
    salt = os.urandom(_SALT_BYTES)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Return True if `password` matches the stored scrypt salted hash."""
    if not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
    except ValueError:
        return False
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=len(expected),
    )
    return hmac.compare_digest(derived, expected)


def create_signed_token(user_id: int, secret: bytes | None = None) -> str:
    """Create an HMAC-SHA256 signed session token: `<user_id>.<nonce>.<signature>`."""
    nonce = secrets.token_urlsafe(24)
    payload = f"{user_id}.{nonce}"
    key = secret if secret is not None else _session_secret()
    sig = hmac.new(key, payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def verify_signed_token(token: str, secret: bytes | None = None) -> bool:
    """Verify the HMAC-SHA256 signature of a session token."""
    parts = token.split(".")
    if len(parts) != 3:
        return False
    user_id_str, nonce, sig = parts
    if not user_id_str.isdigit() or not nonce or not sig:
        return False
    payload = f"{user_id_str}.{nonce}"
    key = secret if secret is not None else _session_secret()
    expected = hmac.new(key, payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected)
