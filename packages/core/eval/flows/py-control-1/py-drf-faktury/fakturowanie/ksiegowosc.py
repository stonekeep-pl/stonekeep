import json
import logging
from pathlib import Path

import requests
from django.conf import settings

from .models import Faktura

logger = logging.getLogger(__name__)

KSIEGOWOSC_URL = settings.KSIEGOWOSC_URL
EKSPORT_DIR = Path(settings.EKSPORT_DIR)


class KlientKsiegowosci:
    def __init__(self, token: str):
        self.sesja = requests.Session()
        self.sesja.headers["Authorization"] = f"Bearer {token}"

    def wyslij(self, sciezka: str, **pola):
        return self.sesja.post(f"{KSIEGOWOSC_URL}/{sciezka}", json=pola, timeout=15)  # EXPECT: identity -> http; government_id -> http; location -> http


def wyslij_do_ksiegowosci(faktura: Faktura) -> None:
    k = faktura.kontrahent
    api = KlientKsiegowosci(settings.KSIEGOWOSC_TOKEN)
    odp = api.wyslij(
        "faktury",
        numer=faktura.numer,
        kwota=str(faktura.kwota),
        nabywca=k.imie_nazwisko,
        nip=k.nip,
        adres=f"{k.adres}, {k.kod_pocztowy}",
    )
    if odp.status_code >= 400:
        logger.warning("Ksiegowosc zwrocila %s dla faktury %s", odp.status_code, faktura.numer)  # EXPECT-NONE


def zglos_status(faktura: Faktura) -> None:
    api = KlientKsiegowosci(settings.KSIEGOWOSC_TOKEN)
    api.wyslij("statusy", numer=faktura.numer, status=faktura.status)


def przelew_zwrotny(faktura: Faktura) -> Path:
    k = faktura.kontrahent
    polecenie = {"kwota": str(faktura.kwota), "waluta": faktura.waluta}
    polecenie["rachunek"] = k.numer_rachunku
    plik = EKSPORT_DIR / f"zwrot-{faktura.numer}.json"
    with open(plik, "w", encoding="utf-8") as f:
        json.dump(polecenie, f)  # EXPECT: financial -> export
    logger.info("Zapisano polecenie zwrotu %s", plik.name)  # EXPECT-NONE
    return plik
