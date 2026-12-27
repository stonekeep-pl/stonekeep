import json
import logging

import requests
from django.conf import settings

from konta.models import Klient

logger = logging.getLogger(__name__)

BEZPIECZNE = {"id", "newsletter"}


def slownik_klienta(klient: Klient) -> dict:
    return {
        "id": klient.id,
        "imie": klient.imie,
        "nazwisko": klient.nazwisko,
        "email": klient.email,
        "telefon": klient.telefon,
        "pesel": klient.pesel,
        "newsletter": klient.newsletter,
    }


def loguj_stopniowo(klient_id):
    klient = Klient.objects.get(pk=klient_id)
    d = slownik_klienta(klient)
    logger.debug("pelny rekord: %s", d)  # EXPECT: identity -> log; contact -> log; government_id -> log
    del d["pesel"]
    logger.info("rekord bez pesel: %s", d)  # EXPECT: identity -> log; contact -> log
    d.pop("email")
    d.pop("telefon", None)
    logger.info("rekord bez kontaktu: %s", d)  # EXPECT: identity -> log
    del d["imie"], d["nazwisko"]
    logger.info("rekord techniczny: %s", d)  # EXPECT-NONE


def loguj_bezpieczne(klient_id):
    d = slownik_klienta(Klient.objects.get(pk=klient_id))
    bezpieczny = {klucz: wartosc for klucz, wartosc in d.items() if klucz in BEZPIECZNE}
    logger.info("klient: %s", bezpieczny)  # EXPECT-NONE
    print(json.dumps(bezpieczny))  # EXPECT-NONE


def eksport_minimalny(sciezka):
    wiersze = list(Klient.objects.values("id", "email", "pesel", "newsletter"))
    for wiersz in wiersze:
        wiersz.pop("pesel")
    with open(sciezka, "w", encoding="utf-8") as plik:
        json.dump(wiersze, plik)  # EXPECT: contact -> export
    for wiersz in wiersze:
        del wiersz["email"]
    with open(sciezka + ".anon", "w", encoding="utf-8") as plik:
        json.dump(wiersze, plik)  # EXPECT-NONE


def wyslij_do_crm_bez_wrazliwych(klient_id):
    klient = Klient.objects.get(pk=klient_id)
    ladunek = slownik_klienta(klient)
    ladunek.pop("pesel", None)
    ladunek = {k: v for k, v in ladunek.items() if k not in ("telefon", "newsletter")}
    requests.post(settings.CRM_URL, json=ladunek, timeout=10)  # EXPECT: identity -> http; contact -> http
    del ladunek["imie"]
    del ladunek["nazwisko"]
    del ladunek["email"]
    requests.post(settings.CRM_URL + "/slad", json=ladunek, timeout=10)  # EXPECT-NONE


def tylko_identyfikatory():
    identyfikatory = list(Klient.objects.filter(newsletter=True).values_list("id", flat=True))
    logger.info("newsletter: %s", identyfikatory)  # EXPECT-NONE
    flagi = list(Klient.objects.values("id", "newsletter"))
    logger.info("flagi: %s", flagi)  # EXPECT-NONE
