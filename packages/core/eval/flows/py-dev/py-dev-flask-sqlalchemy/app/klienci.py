import bcrypt
import segment.analytics as analytics
from flask import Blueprint, current_app, jsonify, request

from .crm import wyslij_do_crm
from .maski import maskuj_email, maskuj_telefon, skrot
from .models import Klient, db

bp = Blueprint("klienci", __name__, url_prefix="/klienci")


@bp.post("/")
def rejestracja():
    imie = request.form["imie"]
    nazwisko = request.form["nazwisko"]
    email = request.form["email"]
    haslo = request.form["haslo"]
    current_app.logger.info("rejestracja: %s", maskuj_email(email))  # EXPECT: contact -> log [mask]
    if Klient.query.filter_by(email=email).first() is not None:
        current_app.logger.warning("adres jest juz zajety")  # EXPECT-NONE
        return jsonify(blad="zajety"), 409
    skrot_hasla = bcrypt.hashpw(haslo.encode("utf-8"), bcrypt.gensalt())
    klient = Klient(imie=imie, nazwisko=nazwisko, email=email, haslo=skrot_hasla)
    db.session.add(klient)  # EXPECT: identity -> storage; contact -> storage; credential -> storage [hash]
    db.session.commit()
    analytics.track(skrot(email), "Rejestracja", {"zrodlo": request.form.get("zrodlo", "www")})  # EXPECT: contact -> analytics [hash]
    wyslij_do_crm(klient)
    return jsonify(id=klient.id), 201


@bp.get("/<int:klient_id>")
def profil(klient_id):
    klient = Klient.query.get_or_404(klient_id)
    current_app.logger.info("profil klienta %s %s", klient.imie, klient.nazwisko)  # EXPECT: identity -> log
    return jsonify(id=klient.id, imie=klient.imie, nazwisko=klient.nazwisko)


@bp.get("/<int:klient_id>/kontakt")
def kontakt(klient_id):
    klient = Klient.query.filter_by(id=klient_id).first()
    if klient is None:
        current_app.logger.info("brak klienta %s", klient_id)  # EXPECT-NONE
        return jsonify(blad="brak"), 404
    current_app.logger.debug("kontakt do klienta %s: %s", klient.id, maskuj_telefon(klient.telefon))  # EXPECT: contact -> log [mask]
    print("pelny nr_zamowienia:", klient.telefon)  # EXPECT: contact -> log
    return jsonify(telefon=klient.telefon, email=klient.email)


@bp.get("/szukaj")
def szukaj():
    strona = request.args.get("strona", 1, type=int)
    current_app.logger.debug("wyszukiwanie, strona %d", strona)  # EXPECT-NONE
    email = request.args.get("email")
    if email:
        current_app.logger.info("szukano po adresie %s", email)  # EXPECT: contact -> log
        klienci = Klient.query.filter_by(email=email).all()
    else:
        klienci = Klient.query.paginate(page=strona, per_page=20).items
    return jsonify([{"id": k.id, "imie": k.imie} for k in klienci])


@bp.post("/import")
def importuj():
    ladunek = request.get_json()
    current_app.logger.info("import klientow: %s", ladunek)  # EXPECT-REVIEW: log
    liczba = 0
    for wpis in ladunek.get("klienci", []):
        db.session.add(Klient(imie=wpis["imie"], nazwisko=wpis["nazwisko"], email=wpis["email"]))  # EXPECT: identity -> storage; contact -> storage
        liczba += 1
    db.session.commit()
    current_app.logger.info("zaimportowano %d klientow", liczba)  # EXPECT-NONE
    return jsonify(zaimportowano=liczba)


@bp.get("/kolumna")
def kolumna():
    nazwa = request.args.get("nazwa", "id")
    klienci = Klient.query.limit(10).all()
    current_app.logger.info("kolumna %s: %s", nazwa, [getattr(k, nazwa) for k in klienci])  # EXPECT-GAP
    return jsonify(ok=True)
