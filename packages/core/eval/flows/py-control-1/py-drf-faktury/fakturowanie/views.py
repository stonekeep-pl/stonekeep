import logging

from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.views import APIView

from .ksiegowosc import wyslij_do_ksiegowosci, zglos_status
from .models import Faktura, Kontrahent
from .serializers import KontrahentSerializer, NowaFakturaSerializer
from .utils import maskuj_nip

logger = logging.getLogger(__name__)


class KontrahentView(APIView):
    def post(self, request):
        ser = KontrahentSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        dane = ser.validated_data
        kontrahent = Kontrahent.objects.create(  # EXPECT: identity -> storage; government_id -> storage; financial -> storage
            imie_nazwisko=dane["imie_nazwisko"],
            nip=dane["nip"],
            numer_rachunku=dane["numer_rachunku"],
        )
        logger.info("Dodano kontrahenta %s, NIP %s", kontrahent.id, maskuj_nip(dane["nip"]))  # EXPECT: government_id -> log [mask]
        return Response({"id": kontrahent.id}, status=201)


@api_view(["POST"])
def wystaw_fakture(request):
    ser = NowaFakturaSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    dane = ser.validated_data
    kontrahent = Kontrahent.objects.get(pk=dane["kontrahent_id"])
    faktura = Faktura.objects.create(  # EXPECT-NONE
        kontrahent_id=kontrahent.id,
        numer=dane["numer"],
        kwota=dane["kwota"],
        waluta="PLN",
        status="wystawiona",
    )
    wyslij_do_ksiegowosci(faktura)
    logger.info("Faktura %s na kwote %s %s", faktura.numer, faktura.kwota, faktura.waluta)  # EXPECT-NONE
    return Response({"numer": faktura.numer}, status=201)


@api_view(["POST"])
def oplacona(request, numer: str):
    faktura = Faktura.objects.filter(numer=numer).first()
    if faktura is None:
        return Response(status=404)
    faktura.status = "oplacona"
    faktura.save(update_fields=["status"])  # EXPECT-NONE
    zglos_status(faktura)
    return Response({"status": faktura.status})


@api_view(["POST"])
def import_kontrahentow(request):
    logger.debug("Import kontrahentow, surowe dane: %s", request.data)  # EXPECT-REVIEW: log
    return Response({"przyjeto": True}, status=202)
