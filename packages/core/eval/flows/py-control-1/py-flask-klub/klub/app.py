import os

import requests
from flask import Flask, jsonify, redirect, request
from sqlalchemy import create_engine
from sqlalchemy.orm import scoped_session, sessionmaker

from .models import Czlonek
from .serwis import SerwisLojalnosci

app = Flask(__name__)
db = scoped_session(sessionmaker(bind=create_engine(os.environ.get("DATABASE_URL", "sqlite:///klub.db"))))

HELPDESK_URL = os.environ.get("HELPDESK_URL", "https://helpdesk.example/api/tickets")


@app.post("/klub/dolacz")
def dolacz():
    f = request.form
    czlonek = Czlonek(
        first_name=f["first_name"],
        last_name=f["last_name"],
        email=f["email"],
        phone=f.get("phone"),
        status="nowy",
    )
    db.add(czlonek)  # EXPECT: identity -> storage; contact -> storage
    db.commit()
    SerwisLojalnosci(db, czlonek).wydaj_kupon()
    app.logger.info("Nowy czlonek klubu: %s %s", czlonek.first_name, czlonek.last_name)  # EXPECT: identity -> log
    return redirect("/klub/dziekujemy")


@app.get("/klub/<int:czlonek_id>/kupon")
def kupon(czlonek_id: int):
    czlonek = db.query(Czlonek).filter(Czlonek.id == czlonek_id).one()
    serwis = SerwisLojalnosci(db, czlonek)
    serwis.identyfikuj()
    nowy = serwis.wydaj_kupon()
    app.logger.info("Kupon %s dla czlonka %s", nowy.kod_rabatowy, czlonek.id)  # EXPECT-NONE
    return jsonify(kod=nowy.kod_rabatowy)


@app.post("/klub/kontakt")
def kontakt():
    app.logger.info("Wiadomosc z formularza klubu: %s", request.form)  # EXPECT-REVIEW: log
    requests.post(HELPDESK_URL, data=request.form, timeout=10)  # EXPECT-REVIEW: http
    return jsonify(ok=True)
