import logging

from rest_framework import serializers

from .models import Klient, Przesylka, Reklamacja

logger = logging.getLogger(__name__)


class KlientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Klient
        fields = ["id", "imie", "nazwisko", "email", "telefon"]
        read_only_fields = ["id"]

    def validate_email(self, value):
        if Klient.objects.filter(email__iexact=value).exists():
            logger.info("proba rejestracji istniejacego adresu %s", value)  # EXPECT: contact -> log
            raise serializers.ValidationError("Adres jest juz zajety")
        return value.lower()

    def validate_telefon(self, value):
        cyfry = "".join(znak for znak in value if znak.isdigit())
        if value and len(cyfry) < 9:
            logger.info("odrzucono numer o dlugosci %d", len(cyfry))  # EXPECT-NONE
            raise serializers.ValidationError("Numer jest za krotki")
        return cyfry


class PublicznyKlientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Klient
        fields = ["id", "imie"]


class PrzesylkaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Przesylka
        fields = ["id", "klient", "ulica", "miasto", "kod_pocztowy", "numer_listu", "status"]
        read_only_fields = ["id", "numer_listu", "status"]

    def validate_kod_pocztowy(self, value):
        if len(value) != 6 or value[2] != "-":
            logger.warning("bledny format kodu pocztowego")  # EXPECT-NONE
            raise serializers.ValidationError("Kod w formacie 00-000")
        return value


class ReklamacjaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Reklamacja
        fields = ["id", "klient", "przesylka", "kategoria", "status"]
        read_only_fields = ["id", "status"]
