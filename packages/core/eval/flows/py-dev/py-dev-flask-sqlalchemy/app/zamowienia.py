import logging
import uuid

import requests
from flask import Blueprint, jsonify, request

from .crm import zglos_sprzedaz
from .maski import maskuj_iban
from .models import Klient, Zamowienie, Zwrot, db

bp = Blueprint("zamowienia", __name__, url_prefix="/zamowienia")
logger = logging.getLogger("sklep.zamowienia")

BANK_URL = "https://api.bankprzelewy.example/v1/transfers"


@bp.post("/")
def nowe():
    dane = request.get_json()
    klient = Klient.query.get_or_404(dane["klient_id"])
    zamowienie = Zamowienie(
        klient_id=klient.id,
        nr_zamowienia="ZA-" + uuid.uuid4().hex[:8].upper(),
        kwota=dane["kwota"],
        ulica=dane["ulica"],
        miasto=dane["miasto"],
        kod_pocztowy=dane["kod_pocztowy"],
    )
    db.session.add(zamowienie)  # EXPECT: location -> storage
    db.session.commit()
    logger.info("zamowienie %s na kwote %s", zamowienie.nr_zamowienia, zamowienie.kwota)  # EXPECT-NONE
    logger.info("dostawa: %s, %s %s", zamowienie.ulica, zamowienie.kod_pocztowy, zamowienie.miasto)  # EXPECT: location -> log
    zglos_sprzedaz(zamowienie)
    return jsonify(nr_zamowienia=zamowienie.nr_zamowienia), 201


@bp.post("/<int:zamowienie_id>/status")
def zmien_status(zamowienie_id):
    zamowienie = Zamowienie.query.get_or_404(zamowienie_id)
    zamowienie.status = request.form["status"]
    db.session.commit()
    logger.info("zamowienie %s ma status %s", zamowienie.nr_zamowienia, zamowienie.status)  # EXPECT-NONE
    return jsonify(status=zamowienie.status)


@bp.post("/<int:zamowienie_id>/zwrot")
def zwrot(zamowienie_id):
    zamowienie = Zamowienie.query.get_or_404(zamowienie_id)
    iban = request.form["iban"]
    nowy = Zwrot(zamowienie_id=zamowienie.id, kwota=zamowienie.kwota, iban=iban)
    db.session.add(nowy)  # EXPECT: financial -> storage
    db.session.commit()
    logger.info("zwrot na rachunek %s", maskuj_iban(iban))  # EXPECT: financial -> log [mask]
    logger.info("zwrot %s dla zamowienia %s", nowy.id, zamowienie.nr_zamowienia)  # EXPECT-NONE
    przelew = {
        "iban": nowy.iban,
        "amount": str(nowy.kwota),
        "title": f"Zwrot {zamowienie.nr_zamowienia}",
        "name": f"{zamowienie.klient.imie} {zamowienie.klient.nazwisko}",
    }
    odp = requests.post(BANK_URL, json=przelew, timeout=20)  # EXPECT: financial -> http; identity -> http
    logger.info("bank odpowiedzial kodem %s", odp.status_code)  # EXPECT-NONE
    return jsonify(id=nowy.id), 201


@bp.get("/raport")
def raport():
    zamowienia = Zamowienie.query.filter_by(status="oplacone").all()
    suma = sum(z.kwota for z in zamowienia)
    logger.info("raport: %d zamowien, suma %s", len(zamowienia), suma)  # EXPECT-NONE
    with open("raport.csv", "w", encoding="utf-8") as plik:
        plik.write("nr_zamowienia;kwota\n")  # EXPECT-NONE
        for z in zamowienia:
            plik.write(f"{z.nr_zamowienia};{z.kwota}\n")  # EXPECT-NONE
    with open("raport_kontakty.csv", "w", encoding="utf-8") as plik:
        for z in zamowienia:
            plik.write(f"{z.nr_zamowienia};{z.klient.email}\n")  # EXPECT: contact -> export
    return jsonify(liczba=len(zamowienia), suma=str(suma))
