import logging
import sys

from django.conf import settings
from django.core.mail import send_mail
from django.core.management.base import BaseCommand

from fakturowanie.models import Faktura, Kontrahent

logger = logging.getLogger(__name__)

TRESC = "Uprzejmie przypominamy o platnosci faktury {numer} na kwote {kwota} {waluta}."


class Command(BaseCommand):
    help = "Wysyla przypomnienia o fakturach po terminie"

    def handle(self, *args, **options):
        zalegle = Faktura.objects.filter(status="po_terminie").select_related("kontrahent")
        for f in zalegle:
            k = f.kontrahent
            tresc = TRESC.format(numer=f.numer, kwota=f.kwota, waluta=f.waluta)
            send_mail(f"Przypomnienie: faktura {f.numer}", tresc, settings.DEFAULT_FROM_EMAIL, [k.email])  # EXPECT: contact -> http
            self.stdout.write(f"Wyslano przypomnienie do faktury {f.numer}")  # EXPECT-NONE

        nipy = list(Kontrahent.objects.filter(faktury__status="po_terminie").values_list("nip", flat=True))
        logger.info("Kontrahentow z zaleglosciami: %d", len(nipy))  # EXPECT-NONE

        for w in Kontrahent.objects.filter(nip="").values("id", "email"):
            print(w["id"])  # EXPECT-NONE
            sys.stderr.write(f"Brak NIP, trzeba napisac na {w['email']}\n")  # EXPECT: contact -> log
