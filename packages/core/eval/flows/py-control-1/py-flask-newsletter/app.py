import hashlib
import logging

import posthog
from flask import Flask, jsonify, request

from db import polacz
from mailing import wyslij_powitanie, zglos_do_dostawcy

app = Flask(__name__)
logger = logging.getLogger("newsletter")


@app.route("/zapisz", methods=["POST"])
def zapisz():
    dane = request.get_json()
    email = dane["email"].strip().lower()
    imie = dane.get("imie", "")
    with polacz() as conn, conn.cursor() as cur:
        cur.execute(  # EXPECT: contact -> storage; identity -> storage
            "INSERT INTO subskrybenci (email, imie, status) VALUES (%s, %s, %s) RETURNING id",
            (email, imie, "oczekuje"),
        )
        nowy_id = cur.fetchone()[0]
    logger.info("Nowy subskrybent id=%s", nowy_id)  # EXPECT-NONE
    skrot = hashlib.sha256(email.encode()).hexdigest()
    posthog.capture(skrot, "newsletter_signup", {"zrodlo": dane.get("zrodlo", "stopka")})  # EXPECT: contact -> analytics [hash]
    wyslij_powitanie(email, imie)
    return jsonify({"id": nowy_id}), 201


@app.route("/wypisz", methods=["POST"])
def wypisz():
    email = request.form["email"]
    with polacz() as conn, conn.cursor() as cur:
        cur.execute("SELECT id, status FROM subskrybenci WHERE email = %s", (email,))
        wiersz = cur.fetchone()
    if wiersz is None:
        logger.warning("Proba wypisania nieznanego adresu %s", email)  # EXPECT: contact -> log
        return jsonify({"ok": False}), 404
    sub_id, status = wiersz
    logger.info("Wypisanie subskrybenta %s (status %s)", sub_id, status)  # EXPECT-NONE
    zglos_do_dostawcy(sub_id, "wypisany")
    return jsonify({"ok": True})


@app.route("/statystyki")
def statystyki():
    with polacz() as conn, conn.cursor() as cur:
        cur.execute("SELECT email, status FROM subskrybenci")
        wiersze = cur.fetchall()
    aktywni = [e for e, s in wiersze if s == "aktywny"]
    logger.info("Aktywnych subskrybentow: %d", len(aktywni))  # EXPECT-NONE
    posthog.capture("system", "newsletter_stats", {"liczba": len(wiersze)})  # EXPECT-NONE
    return jsonify({"liczba": len(aktywni)})
