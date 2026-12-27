import logging
import os

import requests
from django.conf import settings
from django.http import HttpResponse

logger = logging.getLogger(__name__)

CRM_URL = os.environ["CRM_URL"]
MAGAZYN_URL = "http://magazyn.wewnetrzny:8080"
KANAL_OBSLUGI = os.environ.get("KANAL_OBSLUGI_URL", "")


def synchronizuj_klienta(klient):
    requests.post(CRM_URL + "/kontakty", json={"email": klient.email, "imie": klient.imie}, timeout=10)  # EXPECT: contact -> http; identity -> http
    zdarzenie = {"typ": "synchronizacja", "klient_id": klient.id}
    requests.post(settings.CRM_URL + "/zdarzenia", json=zdarzenie, timeout=10)  # EXPECT-NONE


def sprawdz_crm():
    odp = requests.get(os.environ["CRM_URL"] + "/health", timeout=3)  # EXPECT-NONE
    logger.info("crm odpowiada: %s", odp.ok)  # EXPECT-NONE
    return odp.ok


def zarezerwuj_towar(zamowienie):
    rezerwacja = {"zamowienie": zamowienie.numer, "pozycji": zamowienie.liczba_pozycji}
    odp = requests.post(f"{MAGAZYN_URL}/rezerwacje", json=rezerwacja, timeout=5)  # EXPECT-NONE
    logger.info("magazyn: rezerwacja %s, kod %s", zamowienie.numer, odp.status_code)  # EXPECT-NONE


def etykieta_w_magazynie(zamowienie):
    klient = zamowienie.klient
    etykieta = {"numer": zamowienie.numer, "odbiorca": klient.nazwisko, "telefon": klient.telefon}
    requests.post(f"{MAGAZYN_URL}/etykiety", json=etykieta, timeout=5)  # EXPECT: identity -> http; contact -> http


def powiadom_obsluge(klient):
    if klient.email:
        requests.post(KANAL_OBSLUGI, json={"text": "Nowy klient z adresem e-mail"}, timeout=5)  # EXPECT-NONE
    if klient.telefon and klient.newsletter:
        requests.post(KANAL_OBSLUGI, json={"text": f"Klient {klient.id} zgodzil sie na kontakt"}, timeout=5)  # EXPECT-NONE
        requests.post(KANAL_OBSLUGI, json={"text": f"Prosze zadzwonic: {klient.telefon}"}, timeout=5)  # EXPECT: contact -> http


def webhook_platnosci(request):
    logger.info("webhook platnosci: %s", request.body)  # EXPECT-REVIEW: log
    requests.post(settings.CRM_URL + "/webhook", data=request.body, timeout=10)  # EXPECT-REVIEW: http
    logger.info("webhook przekazany dalej")  # EXPECT-NONE
    return HttpResponse(status=204)
