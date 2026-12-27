from django.db import models


class Klient(models.Model):
    imie = models.CharField(max_length=80)
    nazwisko = models.CharField(max_length=120)
    email = models.EmailField(unique=True)
    telefon = models.CharField(max_length=20, blank=True)
    utworzono = models.DateTimeField(auto_now_add=True)


class Przesylka(models.Model):
    klient = models.ForeignKey(Klient, on_delete=models.CASCADE, related_name="przesylki")
    ulica = models.CharField(max_length=160)
    miasto = models.CharField(max_length=80)
    kod_pocztowy = models.CharField(max_length=6)
    numer_listu = models.CharField(max_length=40, blank=True)
    status = models.CharField(max_length=20, default="nowa")
    waga_kg = models.DecimalField(max_digits=6, decimal_places=2, default=1)


class Reklamacja(models.Model):
    KATEGORIE = [
        ("uszkodzenie", "Uszkodzenie w transporcie"),
        ("opoznienie", "Opoznienie"),
        ("brak", "Brak towaru"),
    ]

    klient = models.ForeignKey(Klient, on_delete=models.CASCADE, related_name="reklamacje")
    przesylka = models.ForeignKey(Przesylka, on_delete=models.CASCADE)
    kategoria = models.CharField(max_length=20, choices=KATEGORIE)
    status = models.CharField(max_length=20, default="nowa")
    utworzono = models.DateTimeField(auto_now_add=True)
