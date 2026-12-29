from django.db import models


class Kontrahent(models.Model):
    imie_nazwisko = models.CharField(max_length=200)
    nip = models.CharField(max_length=10, blank=True)
    email = models.EmailField()
    adres = models.CharField(max_length=255)
    kod_pocztowy = models.CharField(max_length=6)
    numer_rachunku = models.CharField(max_length=34, blank=True)


class Faktura(models.Model):
    kontrahent = models.ForeignKey(Kontrahent, on_delete=models.PROTECT, related_name="faktury")
    numer = models.CharField(max_length=30, unique=True)
    kwota = models.DecimalField(max_digits=12, decimal_places=2)
    waluta = models.CharField(max_length=3, default="PLN")
    status = models.CharField(max_length=20, default="wystawiona")
    created_at = models.DateTimeField(auto_now_add=True)
