import logging
import os

import requests
from django.conf import settings
from django.core.mail import send_mail

from .models import Klient, Przesylka, Zamowienie

logger = logging.getLogger(__name__)

KURIER_URL = os.environ.get("KURIER_API_URL", "https://api.kurier.example/v1/przesylki")


def powiadom_kuriera(zamowienie: Zamowienie) -> str:
    klient = zamowienie.klient
    paczka = {"numer": zamowienie.numer, "pobranie": str(zamowienie.kwota)}
    paczka["telefon"] = klient.telefon
    paczka["adres"] = {"ulica": klient.ulica, "kod": klient.kod_pocztowy}
    odp = requests.post(KURIER_URL, json=paczka, timeout=10)  # EXPECT: contact -> http; location -> http
    logger.info("Kurier przyjal %s, status %s", zamowienie.numer, odp.status_code)  # EXPECT-NONE
    return odp.json()["numer_listu"]


def zapisz_przesylke(zamowienie: Zamowienie, numer_listu: str) -> Przesylka:
    k = zamowienie.klient
    return Przesylka.objects.create(  # EXPECT: contact -> storage; location -> storage
        zamowienie=zamowienie,
        numer_listu=numer_listu,
        telefon=k.telefon,
        ulica=k.ulica,
        kod_pocztowy=k.kod_pocztowy,
        status="nadana",
    )


def wyslij_potwierdzenie(klient: Klient, numer: str) -> None:
    tresc = "Dziekujemy za zamowienie %s. Wkrotce przekazemy je kurierowi." % numer
    send_mail("Potwierdzenie zamowienia", tresc, settings.DEFAULT_FROM_EMAIL, [klient.email])  # EXPECT: contact -> http


def oznacz_oplacone(zamowienie_id: int) -> None:
    zamowienie = Zamowienie.objects.get(pk=zamowienie_id)
    zamowienie.status = "oplacone"
    zamowienie.save(update_fields=["status"])  # EXPECT-NONE
