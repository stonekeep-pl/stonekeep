from django.db import models


class Klient(models.Model):
    imie = models.CharField(max_length=80)
    nazwisko = models.CharField(max_length=120)
    email = models.EmailField(unique=True)
    telefon = models.CharField(max_length=20, blank=True)
    ulica = models.CharField(max_length=160)
    kod_pocztowy = models.CharField(max_length=6)
    miasto = models.CharField(max_length=80)
    created_at = models.DateTimeField(auto_now_add=True)


class Zamowienie(models.Model):
    klient = models.ForeignKey(Klient, on_delete=models.PROTECT, related_name="zamowienia")
    numer = models.CharField(max_length=20, unique=True)
    status = models.CharField(max_length=20, default="nowe")
    kwota = models.DecimalField(max_digits=10, decimal_places=2)
    waluta = models.CharField(max_length=3, default="PLN")
    created_at = models.DateTimeField(auto_now_add=True)


class Przesylka(models.Model):
    zamowienie = models.OneToOneField(Zamowienie, on_delete=models.CASCADE)
    numer_listu = models.CharField(max_length=40)
    telefon = models.CharField(max_length=20)
    ulica = models.CharField(max_length=160)
    kod_pocztowy = models.CharField(max_length=6)
    status = models.CharField(max_length=20)


class Powiadomienie(models.Model):
    email = models.EmailField()
    sku = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)
