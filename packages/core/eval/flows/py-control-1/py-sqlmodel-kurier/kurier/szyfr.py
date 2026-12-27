import os

from cryptography.fernet import Fernet

_fernet = Fernet(os.environ["KLUCZ_DANYCH"])


def zaszyfruj(tekst: str) -> str:
    return _fernet.encrypt(tekst.encode()).decode()
