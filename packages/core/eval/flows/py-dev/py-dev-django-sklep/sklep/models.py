from django.db import models


class Klient(models.Model):
    imie = models.CharField(max_length=80)
    nazwisko = models.CharField(max_length=120)
    email = models.EmailField(unique=True)
    telefon = models.CharField(max_length=20, blank=True)
    pesel = models.CharField(max_length=11, blank=True)
    data_urodzenia = models.DateField(null=True, blank=True)
    newsletter = models.BooleanField(default=False)
    utworzono = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "sklep_klient"
        ordering = ["id"]


class Adres(models.Model):
    klient = models.ForeignKey(Klient, on_delete=models.CASCADE, related_name="adresy")
    ulica = models.CharField(max_length=160)
    miasto = models.CharField(max_length=80)
    kod_pocztowy = models.CharField(max_length=6)
    domyslny = models.BooleanField(default=False)

    class Meta:
        db_table = "sklep_adres"


class Zamowienie(models.Model):
    STATUSY = [
        ("nowe", "Nowe"),
        ("nieoplacone", "Nieoplacone"),
        ("oplacone", "Oplacone"),
        ("wyslane", "Wyslane"),
    ]

    klient = models.ForeignKey(Klient, on_delete=models.PROTECT, related_name="zamowienia")
    adres_dostawy = models.ForeignKey(Adres, null=True, on_delete=models.SET_NULL)
    numer = models.CharField(max_length=20, unique=True)
    status = models.CharField(max_length=20, choices=STATUSY, default="nowe")
    kwota = models.DecimalField(max_digits=10, decimal_places=2)
    ip = models.GenericIPAddressField(null=True, blank=True)
    utworzono = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "sklep_zamowienie"
