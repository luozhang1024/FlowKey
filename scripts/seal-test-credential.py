"""Write a disposable DPAPI-protected credential for the packaged smoke test."""
import base64
import ctypes
from ctypes import wintypes
import json
from pathlib import Path
import sys

class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]

def protect(text):
    value = text.encode("utf-8")
    buffer = (ctypes.c_ubyte * len(value)).from_buffer_copy(value)
    source, target = Blob(len(value), buffer), Blob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True).CryptProtectData
    crypt.argtypes = [ctypes.POINTER(Blob), wintypes.LPCWSTR, ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    crypt.restype = wintypes.BOOL
    if not crypt(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise ctypes.WinError(ctypes.get_last_error())
    free = ctypes.WinDLL("kernel32").LocalFree
    free.argtypes, free.restype = [ctypes.c_void_p], ctypes.c_void_p
    try:
        return base64.b64encode(ctypes.string_at(target.data, target.size)).decode("ascii")
    finally:
        free(target.data)

if __name__ == "__main__":
    path = Path(sys.stdin.read()) / "FlowKey" / "credential.json"
    assert path.parent.is_dir()
    path.write_text(json.dumps({"sealed": protect("loopback-fixture-token"), "models": ["fixture-model"]}), encoding="utf-8")
