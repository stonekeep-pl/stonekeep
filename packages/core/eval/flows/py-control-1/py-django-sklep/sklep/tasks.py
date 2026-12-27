import csv
import logging

from celery import shared_task
from django.conf import settings
from django.core.mail import send_mail

from .models import Zamowienie
from .utils import maskuj_email

logger = logging.getLogger(__name__)

RAPORT = "/var/sklep/raporty/nieoplacone.csv"


@shared_task
def przypomnij_o_platnosci(zamowienie_id: int) -> None:
    zamowienie = Zamowienie.objects.select_related("klient").get(pk=zamowienie_id)
    if zamowienie.status != "nowe":
        logger.info("Zamowienie %s juz oplacone, pomijam", zamowienie.numer)  # EXPECT-NONE
        return
    odbiorca = zamowienie.klient.email
    tresc = f"Zamowienie {zamowienie.numer} czeka na platnosc ({zamowienie.kwota} {zamowienie.waluta})."
    send_mail("Przypomnienie o platnosci", tresc, settings.DEFAULT_FROM_EMAIL, [odbiorca])  # EXPECT: contact -> http
    logger.info("Przypomnienie wyslane na %s", maskuj_email(odbiorca))  # EXPECT: contact -> log [mask]


@shared_task
def raport_nieoplaconych() -> int:
    zamowienia = Zamowienie.objects.filter(status="nowe").select_related("klient")
    with open(RAPORT, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        for z in zamowienia:
            w.writerow([z.numer, z.kwota, z.klient.email])  # EXPECT: contact -> export
    liczba = zamowienia.count()
    logger.info("Raport nieoplaconych: %d zamowien", liczba)  # EXPECT-NONE
    return liczba
