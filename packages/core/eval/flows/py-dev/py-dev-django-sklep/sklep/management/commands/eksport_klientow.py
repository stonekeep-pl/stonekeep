import json

from django.core.management.base import BaseCommand

from sklep.models import Klient


class Command(BaseCommand):
    help = "Eksport klientow newslettera do pliku JSON"

    def add_arguments(self, parser):
        parser.add_argument("--plik", default="klienci.json")
        parser.add_argument("--pole", default=None)

    def handle(self, *args, **options):
        klienci = Klient.objects.filter(newsletter=True)
        print("do eksportu:", klienci.count())  # EXPECT-NONE
        rekordy = []
        for klient in klienci:
            rekordy.append(
                {
                    "id": klient.id,
                    "email": klient.email,
                    "data_urodzenia": str(klient.data_urodzenia),
                }
            )
        with open(options["plik"], "w", encoding="utf-8") as plik:
            json.dump(rekordy, plik, ensure_ascii=False)  # EXPECT: contact -> export; demographic -> export
        with open("eksport.log", "a", encoding="utf-8") as dziennik:
            dziennik.write(f"wyeksportowano {len(rekordy)} rekordow\n")  # EXPECT-NONE
        if options["pole"]:
            for klient in klienci:
                print(getattr(klient, options["pole"]))  # EXPECT-GAP
        ostatni = klienci.order_by("-utworzono").values_list("nazwisko", "telefon").first()
        if ostatni:
            nazwisko, telefon = ostatni
            print("ostatnio dodany:", nazwisko)  # EXPECT: identity -> log
            print("telefon zakonczony na", telefon[-3:])  # EXPECT: contact -> log [mask]
        identyfikatory = list(klienci.values_list("id", flat=True))
        print("identyfikatory:", identyfikatory)  # EXPECT-NONE
