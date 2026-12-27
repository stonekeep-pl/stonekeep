import requests
import segment.analytics as analytics
from flask import Blueprint, current_app, request

from .maski import skrot

CRM_URL = "https://app.crmlider.example/api/contacts"

bp = Blueprint("crm", __name__, url_prefix="/crm")


def wyslij_do_crm(klient):
    kontakt = {"first_name": klient.imie, "last_name": klient.nazwisko, "email": klient.email}
    requests.post(CRM_URL, json=kontakt, timeout=10)  # EXPECT: identity -> http; contact -> http
    current_app.logger.info("crm: wyslano kontakt %s", klient.id)  # EXPECT-NONE


def zglos_sprzedaz(zamowienie):
    wlasciwosci = {"kwota": float(zamowienie.kwota), "miasto": zamowienie.miasto}
    analytics.track(skrot(zamowienie.klient.email), "Zamowienie", wlasciwosci)  # EXPECT: contact -> analytics [hash]; location -> analytics
    transakcja = {"nr_zamowienia": zamowienie.nr_zamowienia, "kwota": str(zamowienie.kwota)}
    requests.post(CRM_URL + "/deals", json=transakcja, timeout=10)  # EXPECT-NONE


def usun_z_crm(klient_id):
    odp = requests.delete(f"{CRM_URL}/{klient_id}", timeout=10)  # EXPECT-NONE
    current_app.logger.info("crm: usunieto kontakt %s, kod %s", klient_id, odp.status_code)  # EXPECT-NONE
    return odp.ok


def oznacz_urodziny(klient):
    if klient.data_urodzenia is None:
        current_app.logger.debug("klient %s bez daty urodzenia", klient.id)  # EXPECT-NONE
        return
    dane = {"email": klient.email, "birthday": klient.data_urodzenia.isoformat()}
    requests.patch(f"{CRM_URL}/{klient.id}", json=dane, timeout=10)  # EXPECT: contact -> http; demographic -> http
    analytics.identify(str(klient.id), {"birthday": klient.data_urodzenia.isoformat()})  # EXPECT: demographic -> analytics


@bp.post("/formularz")
def przekaz_formularz():
    odp = requests.post(CRM_URL + "/forms", json=request.get_json(), timeout=10)  # EXPECT-REVIEW: http
    current_app.logger.info("crm: formularz przekazany, kod %s", odp.status_code)  # EXPECT-NONE
    return "", 202
