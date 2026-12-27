import json
import logging

from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST

from .models import Klient, Powiadomienie, Zamowienie
from .services import powiadom_kuriera, wyslij_potwierdzenie, zapisz_przesylke
from .utils import wartosc_pola

logger = logging.getLogger(__name__)


@require_POST
def zloz_zamowienie(request):
    dane = json.loads(request.body)
    klient = Klient.objects.get(pk=dane["klient_id"])
    zamowienie = Zamowienie.objects.create(  # EXPECT-NONE
        klient=klient,
        numer=dane["numer"],
        kwota=dane["kwota"],
        waluta="PLN",
        status="nowe",
    )
    logger.info("Nowe zamowienie %s dla %s", zamowienie.numer, klient.email)  # EXPECT: contact -> log
    numer_listu = powiadom_kuriera(zamowienie)
    zapisz_przesylke(zamowienie, numer_listu)
    wyslij_potwierdzenie(klient, zamowienie.numer)
    logger.debug("Zamowienie %s, kwota %s %s", zamowienie.numer, zamowienie.kwota, zamowienie.waluta)  # EXPECT-NONE
    return JsonResponse({"numer": zamowienie.numer}, status=201)


@require_POST
def zapisz_na_powiadomienie(request):
    email = request.POST["email"]
    sku = request.POST.get("sku", "")
    wpis = Powiadomienie()
    wpis.email = email
    wpis.sku = sku
    wpis.save()  # EXPECT: contact -> storage
    logger.info("Powiadomienie o dostepnosci dla sku %s", sku)  # EXPECT-NONE
    return JsonResponse({"ok": True})


@require_GET
def podglad_pola(request, klient_id: int):
    klient = Klient.objects.get(pk=klient_id)
    pole = request.GET.get("pole", "created_at")
    wartosc = wartosc_pola(klient, pole)
    logger.info("Podglad pola %s klienta %s", pole, klient_id)  # EXPECT-NONE
    return JsonResponse({pole: str(wartosc)})
