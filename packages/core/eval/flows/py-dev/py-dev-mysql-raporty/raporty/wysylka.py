import asyncio
import http.client
import json
import logging
import urllib.parse
import urllib.request

import aiohttp

from .baza import klient_po_id, klienci_strumieniem, polacz
from .klienci import aktywne_adresy

logger = logging.getLogger("raporty.wysylka")

NEWSLETTER_URL = "https://api.listamailowa.example/v2/subscribers"
SMS_HOST = "api.smsbramka.example"
HURTOWNIA_URL = "https://b2b.hurtowniapolnoc.example/api/odbiorcy"


def zapisz_do_newslettera(adresy):
    dane = json.dumps({"emails": adresy}).encode("utf-8")
    zadanie = urllib.request.Request(
        NEWSLETTER_URL,
        data=dane,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(zadanie, timeout=15) as odp:  # EXPECT: contact -> http
        kod = odp.status
    logger.info("newsletter: kod %s", kod)  # EXPECT-NONE


def sprawdz_dostepnosc():
    with urllib.request.urlopen(NEWSLETTER_URL + "/ping", timeout=5) as odp:  # EXPECT-NONE
        return odp.status == 200


def wyslij_sms(telefon, tekst="Twoje zamowienie jest gotowe do odbioru"):
    polaczenie = http.client.HTTPSConnection(SMS_HOST, timeout=10)
    try:
        parametry = urllib.parse.urlencode({"to": telefon, "text": tekst})
        polaczenie.request("POST", "/send", body=parametry)  # EXPECT: contact -> http
        odp = polaczenie.getresponse()
        logger.info("sms: kod %s", odp.status)  # EXPECT-NONE
    except OSError:
        logger.exception("bramka sms niedostepna")  # EXPECT-NONE
    finally:
        polaczenie.close()


def stan_konta_sms():
    polaczenie = http.client.HTTPSConnection(SMS_HOST, timeout=10)
    polaczenie.request("GET", "/balance")  # EXPECT-NONE
    saldo = json.loads(polaczenie.getresponse().read())["balance"]
    polaczenie.close()
    return saldo


async def wyslij_do_hurtowni(wiersze):
    async with aiohttp.ClientSession() as sesja:
        for w in wiersze:
            ladunek = {"odbiorca": f"{w['imie']} {w['nazwisko']}", "miasto": w["miasto"]}
            async with sesja.post(HURTOWNIA_URL, json=ladunek) as odp:  # EXPECT: identity -> http; location -> http
                if odp.status >= 400:
                    logger.error("hurtownia odrzucila klienta %s", w["id"])  # EXPECT-NONE
        async with sesja.get(HURTOWNIA_URL + "/status") as odp:  # EXPECT-NONE
            logger.info("hurtownia: kod %s", odp.status)  # EXPECT-NONE


def main():
    conn = polacz()
    try:
        if sprawdz_dostepnosc():
            zapisz_do_newslettera(aktywne_adresy(conn))
        klient = klient_po_id(conn, 1)
        if klient and klient["telefon"]:
            wyslij_sms(klient["telefon"])
        asyncio.run(wyslij_do_hurtowni(list(klienci_strumieniem(conn))))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
