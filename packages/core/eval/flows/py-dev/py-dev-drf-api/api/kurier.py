import logging

import requests

logger = logging.getLogger(__name__)

KURIER_API = "https://api.paczkomat24.example/v1"


def nadaj_przesylke(przesylka):
    klient = przesylka.klient
    ladunek = {
        "receiver": {
            "name": f"{klient.imie} {klient.nazwisko}",
            "phone": klient.telefon,
            "email": klient.email,
        },
        "address": {
            "street": przesylka.ulica,
            "city": przesylka.miasto,
            "zip": przesylka.kod_pocztowy,
        },
        "reference": przesylka.pk,
    }
    odp = requests.post(f"{KURIER_API}/shipments", json=ladunek, timeout=15)  # EXPECT: identity -> http; contact -> http; location -> http
    odp.raise_for_status()
    logger.info("kurier przyjal przesylke %s", przesylka.pk)  # EXPECT-NONE
    return odp.json()["tracking_number"]


def sprawdz_status(numer_listu):
    odp = requests.get(f"{KURIER_API}/tracking/{numer_listu}", timeout=10)  # EXPECT-NONE
    if odp.status_code != 200:
        logger.warning("kurier zwrocil kod %s", odp.status_code)  # EXPECT-NONE
        return "nieznany"
    return odp.json().get("status", "nieznany")


def zamow_podjazd(przesylki):
    liczba = len(przesylki)
    waga = sum(p.waga_kg for p in przesylki)
    odp = requests.post(f"{KURIER_API}/pickups", json={"count": liczba, "weight": str(waga)}, timeout=10)  # EXPECT-NONE
    logger.info("zamowiono podjazd po %d paczek, kod %s", liczba, odp.status_code)  # EXPECT-NONE
    return odp.ok


def powiadom_sms(przesylka):
    telefon = przesylka.klient.telefon
    if not telefon:
        logger.info("przesylka %s bez telefonu, pomijam sms", przesylka.pk)  # EXPECT-NONE
        return False
    requests.post(f"{KURIER_API}/sms", data={"to": telefon, "tracking": przesylka.numer_listu}, timeout=10)  # EXPECT: contact -> http
    logger.info("sms wyslany na numer konczacy sie na %s", telefon[-3:])  # EXPECT: contact -> log [mask]
    return True


def zmien_adres_doreczenia(przesylka, ulica, miasto, kod_pocztowy):
    przesylka.ulica = ulica
    przesylka.miasto = miasto
    przesylka.kod_pocztowy = kod_pocztowy
    przesylka.save(update_fields=["ulica", "miasto", "kod_pocztowy"])  # EXPECT: location -> storage
    adres = {"street": przesylka.ulica, "city": przesylka.miasto, "zip": przesylka.kod_pocztowy}
    requests.put(f"{KURIER_API}/shipments/{przesylka.numer_listu}/address", json=adres, timeout=10)  # EXPECT: location -> http
    logger.info("zmieniono adres przesylki %s", przesylka.numer_listu)  # EXPECT-NONE
