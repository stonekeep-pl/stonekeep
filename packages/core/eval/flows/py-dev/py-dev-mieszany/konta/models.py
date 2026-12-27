from django.db import models


class Klient(models.Model):
    imie = models.CharField(max_length=80)
    nazwisko = models.CharField(max_length=120)
    email = models.EmailField(unique=True)
    telefon = models.CharField(max_length=20, blank=True)
    pesel = models.CharField(max_length=11, blank=True)
    iban = models.CharField(max_length=34, blank=True)
    data_urodzenia = models.DateField(null=True, blank=True)
    haslo = models.CharField(max_length=128)
    newsletter = models.BooleanField(default=False)
    utworzono = models.DateTimeField(auto_now_add=True)


class Zamowienie(models.Model):
    klient = models.ForeignKey(Klient, on_delete=models.PROTECT, related_name="zamowienia")
    numer = models.CharField(max_length=20, unique=True)
    status = models.CharField(max_length=20, default="nowe")
    kwota = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    liczba_pozycji = models.PositiveIntegerField(default=0)
    utworzono = models.DateTimeField(auto_now_add=True)
