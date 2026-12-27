import json
import logging
import os
import smtplib

from flask import Flask, jsonify, request

from archiwum import zapisz_rozmowe
from asystent import klient, streszcz_opinie, zapytaj_model
from platnosci import maskuj_iban, zlec_zwrot

app = Flask(__name__)
logger = logging.getLogger("obsluga")

SMTP_HOST = os.environ.get("SMTP_HOST", "smtp.sklep.example")
BOK_ADRES = "bok@sklep.example"


class Profil:
    pass


@app.post("/czat")
def czat():
    dane = request.get_json()
    pytanie = dane["pytanie"]
    numer = dane.get("numer_zamowienia")
    email = dane.get("email")
    logger.info("Czat: pytanie o zamowienie %s", numer)  # EXPECT-NONE
    odpowiedz = zapytaj_model(pytanie, numer_zamowienia=numer)
    if email:
        zapisz_rozmowe(email, numer, odpowiedz)
    return jsonify(odpowiedz=odpowiedz)


@app.post("/zwrot")
def zwrot():
    imie = request.form["imie"]
    nazwisko = request.form["nazwisko"]
    iban = request.form["iban"]
    numer = request.form["numer_zamowienia"]
    odpowiedz = zapytaj_model("Przygotuj potwierdzenie przyjecia zwrotu.", numer_zamowienia=numer, imie=imie)
    logger.info("Zwrot %s na rachunek %s", numer, maskuj_iban(iban))  # EXPECT: financial -> log [mask]
    zlec_zwrot(numer, iban, f"{imie} {nazwisko}")
    return jsonify(odpowiedz=odpowiedz)


@app.post("/opinia")
def opinia():
    dane = request.json
    if (telefon := dane.get("telefon")):
        logger.info("Prosba o kontakt telefoniczny: %s", telefon)  # EXPECT: contact -> log
    dane.pop("telefon", None)
    dane.pop("email", None)
    logger.info("Opinia przyjeta, ocena %s", dane.get("ocena"))  # EXPECT-NONE
    return jsonify(streszczenie=streszcz_opinie(dane["tresc"], dane.get("ocena")))


@app.post("/kontakt")
def kontakt():
    email = request.form["email"]
    telefon = request.form.get("telefon", "")
    kategoria = request.form.get("kategoria", "inne")
    tresc_maila = "Subject: Formularz kontaktowy\r\n\r\nOd: %s\nTelefon: %s\n" % (email, telefon)
    with smtplib.SMTP(SMTP_HOST) as smtp:
        smtp.sendmail(BOK_ADRES, [BOK_ADRES], tresc_maila)  # EXPECT: contact -> http
    logger.info("Formularz kontaktowy, kategoria: %s", kategoria)  # EXPECT-NONE
    return jsonify(ok=True)


@app.post("/webhook")
def webhook():
    print(request.json)  # EXPECT-REVIEW: log
    odp = klient.responses.create(model="gpt-4o-mini", input=json.dumps(request.get_json()))  # EXPECT-REVIEW: ai
    return jsonify(wynik=odp.output_text)


@app.post("/profil")
def profil():
    dane = request.get_json()
    profil_klienta = Profil()
    for klucz, wartosc in dane.items():
        setattr(profil_klienta, klucz, wartosc)  # EXPECT-GAP
    logger.info("Zaktualizowano profil, pol: %d", len(dane))  # EXPECT-NONE
    return jsonify(ok=True)
