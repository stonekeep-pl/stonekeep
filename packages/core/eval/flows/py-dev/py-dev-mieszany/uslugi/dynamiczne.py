import importlib
import logging

from konta.models import Klient

logger = logging.getLogger(__name__)


def pokaz_pole(klient: Klient, nazwa: str):
    logger.info("pole %s: %s", nazwa, getattr(klient, nazwa))  # EXPECT-GAP


def pokaz_z_dict(klient: Klient, klucz: str):
    print(klient.__dict__[klucz])  # EXPECT-GAP


def uruchom_wtyczke(nazwa_modulu: str, klient: Klient):
    modul = importlib.import_module(f"wtyczki.{nazwa_modulu}")
    modul.wyslij(klient.email)  # EXPECT-GAP


def oblicz(wyrazenie: str, klient: Klient):
    logger.info("wynik: %s", eval(wyrazenie, {"klient": klient}))  # EXPECT-GAP


def eksport_pol(klient: Klient, pola: list[str], sciezka: str):
    with open(sciezka, "w", encoding="utf-8") as plik:
        plik.write("eksport pol klienta\n")  # EXPECT-NONE
        for pole in pola:
            plik.write(f"{pole}={getattr(klient, pole)}\n")  # EXPECT-GAP


def stale_pole(klient: Klient):
    logger.info("email: %s", getattr(klient, "email"))  # EXPECT: contact -> log
    logger.info("id: %s", getattr(klient, "id"))  # EXPECT-NONE


def przeglad(klient_id: int, pola: list[str]):
    klient = Klient.objects.get(pk=klient_id)
    for pole in pola:
        pokaz_pole(klient, pole)
    stale_pole(klient)
    logger.info("przejrzano pol: %d", len(pola))  # EXPECT-NONE
