from rest_framework import serializers


class KontrahentSerializer(serializers.Serializer):
    imie_nazwisko = serializers.CharField(max_length=200)
    nip = serializers.CharField(max_length=10)
    email = serializers.EmailField()
    adres = serializers.CharField(max_length=255)
    kod_pocztowy = serializers.CharField(max_length=6)
    numer_rachunku = serializers.CharField(max_length=34, allow_blank=True)


class NowaFakturaSerializer(serializers.Serializer):
    kontrahent_id = serializers.IntegerField()
    numer = serializers.CharField(max_length=30)
    kwota = serializers.DecimalField(max_digits=12, decimal_places=2)
