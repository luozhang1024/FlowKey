import base64
import binascii
import hashlib
import hmac
import secrets
import struct
import time


def now() -> int:
    return int(time.time())


def uid() -> str:
    return secrets.token_hex(16)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    result = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1)
    return f'{salt}:{result.hex()}'


def verify_password(password: str, encoded: str) -> bool:
    salt, expected = encoded.split(':')
    result = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1)
    return hmac.compare_digest(result.hex(), expected)


def totp(secret: str, at: int | None = None) -> str:
    key = base64.b32decode(secret.upper() + '=' * (-len(secret) % 8))
    data = hmac.new(key, struct.pack('>Q', (now() if at is None else at) // 30), hashlib.sha1).digest()
    offset = data[-1] & 15
    return f'{(struct.unpack(">I", data[offset:offset + 4])[0] & 0x7fffffff) % 1000000:06d}'


def verify_totp(secret: str, code: str) -> bool:
    if not secret or len(code) != 6 or not code.isascii() or not code.isdigit():
        return False
    try:
        return any(hmac.compare_digest(totp(secret, now() + delta), code) for delta in (-30, 0, 30))
    except (binascii.Error, ValueError):
        return False
