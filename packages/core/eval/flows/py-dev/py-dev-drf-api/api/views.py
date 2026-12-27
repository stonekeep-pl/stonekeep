import logging

import requests
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from .asystent import zaproponuj_odpowiedz
from .kurier import nadaj_przesylke, powiadom_sms, sprawdz_status
from .models import Klient, Przesylka, Reklamacja
from .serializers import KlientSerializer, PrzesylkaSerializer, ReklamacjaSerializer

logger = logging.getLogger(__name__)

CRM_HOOK = "https://hooks.crmlider.example/in/sklep"


class KlientViewSet(viewsets.ModelViewSet):
    queryset = Klient.objects.all()
    serializer_class = KlientSerializer

    def create(self, request, *args, **kwargs):
        logger.debug("dane wejsciowe: %s", request.data)  # EXPECT-REVIEW: log
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dane = serializer.validated_data
        logger.info("rejestracja klienta %s %s", dane["imie"], dane["nazwisko"])  # EXPECT: identity -> log
        klient = Klient.objects.create(  # EXPECT: identity -> storage; contact -> storage
            imie=dane["imie"],
            nazwisko=dane["nazwisko"],
            email=dane["email"],
            telefon=dane.get("telefon", ""),
        )
        logger.info("klient %s zapisany", klient.pk)  # EXPECT-NONE
        return Response(KlientSerializer(klient).data, status=status.HTTP_201_CREATED)

    def retrieve(self, request, *args, **kwargs):
        klient = self.get_object()
        logger.info("odczyt klienta %s", klient.email)  # EXPECT: contact -> log
        return Response(KlientSerializer(klient).data)

    @action(detail=True, methods=["post"])
    def zmien_telefon(self, request, pk=None):
        klient = self.get_object()
        nowy = request.data["telefon"]
        logger.info("zmiana telefonu klienta %s na %s", klient.pk, nowy)  # EXPECT: contact -> log
        klient.telefon = nowy
        klient.save(update_fields=["telefon"])  # EXPECT: contact -> storage
        return Response({"ok": True})

    @action(detail=False)
    def statystyki(self, request):
        liczba = Klient.objects.count()
        z_telefonem = Klient.objects.exclude(telefon="").count()
        logger.info("statystyki: %d klientow, %d z telefonem", liczba, z_telefonem)  # EXPECT-NONE
        return Response({"klienci": liczba, "z_telefonem": z_telefonem})

    @action(detail=False)
    def pierwszy(self, request):
        pole = request.query_params.get("sortuj", "id")
        klient = Klient.objects.order_by(pole).first()
        logger.info("pierwszy wg %s: %s", pole, getattr(klient, pole))  # EXPECT-GAP
        return Response(KlientSerializer(klient).data)

    @action(detail=False, methods=["post"])
    def formularz(self, request):
        requests.post(CRM_HOOK, json=request.data, timeout=10)  # EXPECT-REVIEW: http
        return Response(status=status.HTTP_202_ACCEPTED)


class PrzesylkaViewSet(viewsets.ModelViewSet):
    queryset = Przesylka.objects.select_related("klient")
    serializer_class = PrzesylkaSerializer

    def create(self, request, *args, **kwargs):
        serializer = PrzesylkaSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dane = serializer.validated_data
        klient = get_object_or_404(Klient, pk=request.data["klient"])
        przesylka = Przesylka.objects.create(  # EXPECT: location -> storage
            klient=klient,
            ulica=dane["ulica"],
            miasto=dane["miasto"],
            kod_pocztowy=dane["kod_pocztowy"],
        )
        przesylka.numer_listu = nadaj_przesylke(przesylka)
        przesylka.status = "nadana"
        przesylka.save(update_fields=["numer_listu", "status"])  # EXPECT-NONE
        logger.info("nadano przesylke %s", przesylka.numer_listu)  # EXPECT-NONE
        powiadom_sms(przesylka)
        return Response(PrzesylkaSerializer(przesylka).data, status=status.HTTP_201_CREATED)

    @action(detail=True)
    def sledzenie(self, request, pk=None):
        przesylka = self.get_object()
        stan = sprawdz_status(przesylka.numer_listu)
        logger.info("status przesylki %s: %s", przesylka.numer_listu, stan)  # EXPECT-NONE
        return Response({"status": stan})


class ReklamacjaViewSet(viewsets.ModelViewSet):
    queryset = Reklamacja.objects.all()
    serializer_class = ReklamacjaSerializer

    def create(self, request, *args, **kwargs):
        klient = get_object_or_404(Klient, pk=request.data["klient"])
        przesylka = get_object_or_404(Przesylka, pk=request.data["przesylka"], klient=klient)
        reklamacja = Reklamacja.objects.create(  # EXPECT-NONE
            klient=klient,
            przesylka=przesylka,
            kategoria=request.data["kategoria"],
        )
        logger.info("reklamacja %s od %s %s", reklamacja.pk, klient.imie, klient.nazwisko)  # EXPECT: identity -> log
        szkic = zaproponuj_odpowiedz(reklamacja)
        logger.info("szkic odpowiedzi ma %d znakow", len(szkic))  # EXPECT-NONE
        return Response({"id": reklamacja.pk, "szkic": szkic}, status=status.HTTP_201_CREATED)
