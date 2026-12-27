import json
import logging

import requests
from django.conf import settings
from django.core.mail import send_mail
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views import View
from django.views.decorators.http import require_POST

from .models import Adres, Klient, Zamowienie
from .tasks import wyslij_potwierdzenie

logger = logging.getLogger(__name__)

KURIER_URL = "https://api.szybkapaczka.example/v2/przesylki"


@require_POST
def rejestracja(request):
    email = request.POST["email"]
    imie = request.POST.get("imie", "")
    nazwisko = request.POST.get("nazwisko", "")
    logger.info("rejestracja z formularza %s", request.POST.get("zrodlo"))  # EXPECT-NONE
    logger.info("nowy klient %s", email)  # EXPECT: contact -> log
    klient = Klient.objects.create(imie=imie, nazwisko=nazwisko, email=email)  # EXPECT: identity -> storage; contact -> storage
    logger.info("utworzono klienta id=%s", klient.id)  # EXPECT-NONE
    wyslij_potwierdzenie.delay(klient.id)
    return JsonResponse({"id": klient.id}, status=201)


@require_POST
def zloz_zamowienie(request):
    dane = json.loads(request.body)
    logger.debug("surowe dane zamowienia: %s", dane)  # EXPECT-REVIEW: log
    klient = get_object_or_404(Klient, pk=dane["klient_id"])
    adres = Adres.objects.create(  # EXPECT: location -> storage
        klient=klient,
        ulica=dane["ulica"],
        miasto=dane["miasto"],
        kod_pocztowy=dane["kod_pocztowy"],
    )
    zamowienie = Zamowienie(klient=klient, adres_dostawy=adres, numer=dane["numer"], kwota=dane["kwota"])
    zamowienie.ip = request.META.get("REMOTE_ADDR")
    zamowienie.save()  # EXPECT: online_identifier -> storage
    paczka = {
        "odbiorca": f"{klient.imie} {klient.nazwisko}",
        "telefon": klient.telefon,
        "ulica": adres.ulica,
        "miasto": adres.miasto,
        "kod": adres.kod_pocztowy,
    }
    odpowiedz = requests.post(KURIER_URL, json=paczka, timeout=10)  # EXPECT: identity -> http; contact -> http; location -> http
    logger.info("kurier odpowiedzial %s dla zamowienia %s", odpowiedz.status_code, zamowienie.numer)  # EXPECT-NONE
    return JsonResponse({"numer": zamowienie.numer})


def szczegoly_zamowienia(request, pk):
    zamowienie = get_object_or_404(Zamowienie, pk=pk)
    logger.info("podglad zamowienia %s przez %s", zamowienie.numer, zamowienie.klient.email)  # EXPECT: contact -> log
    if zamowienie.klient.telefon:
        logger.info("zamowienie %s ma telefon kontaktowy", zamowienie.numer)  # EXPECT-NONE
    return JsonResponse({"numer": zamowienie.numer, "status": zamowienie.status})


def podglad_pola(request, pk):
    klient = get_object_or_404(Klient, pk=pk)
    pole = request.GET.get("pole", "id")
    logger.info("podglad pola %s: %s", pole, getattr(klient, pole))  # EXPECT-GAP
    return JsonResponse({"ok": True})


class KlientView(View):
    def get(self, request, pk):
        klient = Klient.objects.only("imie", "email").get(pk=pk)
        logger.info("pobrano profil %s", klient.imie)  # EXPECT: identity -> log
        return JsonResponse({"imie": klient.imie, "email": klient.email})

    def post(self, request, pk):
        klient = get_object_or_404(Klient, pk=pk)
        dane = json.loads(request.body)
        klient.telefon = dane["telefon"]
        klient.save(update_fields=["telefon"])  # EXPECT: contact -> storage
        logger.info("zmieniono telefon klienta %s", klient.pk)  # EXPECT-NONE
        return JsonResponse({"ok": True})

    def delete(self, request, pk):
        klient = get_object_or_404(Klient, pk=pk)
        liczba = klient.zamowienia.count()
        logger.warning("usuwanie klienta %s, zamowien: %d", pk, liczba)  # EXPECT-NONE
        send_mail(  # EXPECT: identity -> http; contact -> http
            "Prosba o usuniecie konta",
            f"Klient {klient.imie} {klient.nazwisko} ({klient.email}) prosi o usuniecie konta.",
            settings.DEFAULT_FROM_EMAIL,
            ["rodo@sklep.example"],
        )
        return JsonResponse({"przyjeto": True}, status=202)


class ListaNewsletteraView(View):
    def get(self, request):
        emaile = list(Klient.objects.filter(newsletter=True).values_list("email", flat=True))
        logger.info("lista newslettera: %d adresow", len(emaile))  # EXPECT-NONE
        pierwszy = Klient.objects.filter(newsletter=True).first()
        if pierwszy is not None:
            print("pierwszy odbiorca:", pierwszy.email)  # EXPECT: contact -> log
        wiersze = Klient.objects.values("id", "imie", "telefon")
        for wiersz in wiersze:
            logger.debug("wiersz %s %s", wiersz["imie"], wiersz["telefon"])  # EXPECT: identity -> log; contact -> log
        return JsonResponse({"liczba": len(emaile)})
