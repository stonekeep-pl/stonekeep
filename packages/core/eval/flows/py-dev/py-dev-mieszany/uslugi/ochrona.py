import hashlib
import hmac
import logging
import os

import posthog
import requests
from cryptography.fernet import Fernet

logger = logging.getLogger(__name__)

KLUCZ_HMAC = os.environ.get("KLUCZ_HMAC", "dev").encode("utf-8")
fernet = Fernet(os.environ["KLUCZ_SZYFROWANIA"])


def skrot_email(email):
    return hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest()


def podpis(wartosc):
    return hmac.new(KLUCZ_HMAC, wartosc.encode("utf-8"), hashlib.sha256).hexdigest()


def zglos_do_analityki(klient):
    posthog.capture(skrot_email(klient.email), "aktywny_klient", {"newsletter": klient.newsletter})  # EXPECT: contact -> analytics [hash]
    posthog.capture(podpis(klient.telefon), "ma_telefon")  # EXPECT: contact -> analytics [hash]
    posthog.capture(str(klient.id), "odswiezenie_profilu")  # EXPECT-NONE


def zapisz_kopie(klient, katalog):
    szyfrogram = fernet.encrypt(klient.pesel.encode("utf-8"))
    with open(os.path.join(katalog, f"{klient.id}.bin"), "wb") as plik:
        plik.write(szyfrogram)  # EXPECT: government_id -> export [encrypt]
    with open(os.path.join(katalog, "indeks.txt"), "a", encoding="utf-8") as indeks:
        indeks.write(f"{klient.id}.bin\n")  # EXPECT-NONE


def wyslij_iban_do_archiwum(klient):
    iban_zaszyfrowany = fernet.encrypt(klient.iban.encode("utf-8")).decode("ascii")
    ladunek = {"id": klient.id, "iban": iban_zaszyfrowany}
    requests.post(os.environ["ARCHIWUM_URL"], json=ladunek, timeout=10)  # EXPECT: financial -> http [encrypt]


def loguj_maski(klient):
    logger.info("email: %s", klient.email[:2] + "***")  # EXPECT: contact -> log [mask]
    logger.info("telefon: ***%s", klient.telefon[-3:])  # EXPECT: contact -> log [mask]
    logger.info("iban: %s...%s", klient.iban[:4], klient.iban[-4:])  # EXPECT: financial -> log [mask]
    logger.info("email w calosci: %s", klient.email)  # EXPECT: contact -> log


def zmien_haslo(klient, nowe_haslo):
    sol = os.urandom(16)
    skrot = hashlib.pbkdf2_hmac("sha256", nowe_haslo.encode("utf-8"), sol, 200_000)
    klient.haslo = sol.hex() + "$" + skrot.hex()
    klient.save(update_fields=["haslo"])  # EXPECT: credential -> storage [hash]
    logger.info("zmieniono haslo klienta %s", klient.id)  # EXPECT-NONE


def loguj_skroty(klient):
    logger.info("skrot adresu: %s", skrot_email(klient.email))  # EXPECT: contact -> log [hash]
    logger.info("podpis pesel: %s", podpis(klient.pesel))  # EXPECT: government_id -> log [hash]
    logger.info("algorytm: %s", "sha256")  # EXPECT-NONE
