import csv
import logging

import requests
from celery import shared_task
from django.conf import settings
from django.core.mail import send_mail

from .models import Klient, Zamowienie

logger = logging.getLogger(__name__)

SMS_URL = "https://api.smsbramka.example/v1/send"


@shared_task
def wyslij_potwierdzenie(klient_id):
    klient = Klient.objects.get(pk=klient_id)
    tresc = f"Dzien dobry {klient.imie}, konto dla adresu {klient.email} jest aktywne."
    send_mail("Witamy w sklepie", tresc, settings.DEFAULT_FROM_EMAIL, [klient.email])  # EXPECT: identity -> http; contact -> http
    logger.info("potwierdzenie wyslane, klient %s", klient_id)  # EXPECT-NONE


@shared_task(bind=True, max_retries=3)
def przypomnij_o_platnosci(self, zamowienie_id):
    zamowienie = Zamowienie.objects.select_related("klient").get(pk=zamowienie_id)
    if zamowienie.status != "nieoplacone":
        logger.info("zamowienie %s nie wymaga przypomnienia", zamowienie.numer)  # EXPECT-NONE
        return False
    tekst = f"Zamowienie {zamowienie.numer} czeka na platnosc"
    try:
        requests.post(SMS_URL, data={"to": zamowienie.klient.telefon, "text": tekst}, timeout=5)  # EXPECT: contact -> http
    except requests.RequestException as blad:
        logger.error("bramka sms nie odpowiada: %s", type(blad).__name__)  # EXPECT-NONE
        raise self.retry(exc=blad, countdown=60)
    return True


@shared_task
def raport_dzienny():
    zamowienia = Zamowienie.objects.filter(status="nowe").select_related("klient")
    with open("/var/raporty/nowe_zamowienia.csv", "w", newline="", encoding="utf-8") as plik:
        writer = csv.writer(plik)
        writer.writerow(["numer", "kwota", "email", "nazwisko"])  # EXPECT-NONE
        for z in zamowienia:
            writer.writerow([z.numer, z.kwota, z.klient.email, z.klient.nazwisko])  # EXPECT: contact -> export; identity -> export
    logger.info("raport dzienny: %d zamowien", zamowienia.count())  # EXPECT-NONE


def zaplanuj_przypomnienia():
    identyfikatory = Zamowienie.objects.filter(status="nieoplacone").values_list("id", flat=True)
    for pk in identyfikatory:
        przypomnij_o_platnosci.delay(pk)
    logger.info("zaplanowano %d przypomnien", len(identyfikatory))  # EXPECT-NONE
