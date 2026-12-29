import hashlib
import os
import sys

import posthog
import segment.analytics as analytics
from mixpanel import Mixpanel

from .baza import klient_po_id, logowania, polacz, polacz_pymysql

mp = Mixpanel(os.environ.get("MIXPANEL_TOKEN", "test"))


def _skrot(tekst):
    return hashlib.sha256(tekst.encode("utf-8")).hexdigest()


def zdarzenie(nazwa, klient_id, **wlasciwosci):
    analytics.track(str(klient_id), nazwa, wlasciwosci)  # EXPECT: location -> analytics; online_identifier -> analytics


def zglos_zakup(klient, kwota):
    zdarzenie("Zakup", klient["id"], kwota=float(kwota), miasto=klient["miasto"])


def zglos_logowanie(klient_id, wpis):
    zdarzenie("Logowanie", klient_id, ip=wpis["ip"])


def identyfikuj(klient):
    cechy = {"email": klient["email"], "name": f"{klient['imie']} {klient['nazwisko']}"}
    analytics.identify(str(klient["id"]), cechy)  # EXPECT: contact -> analytics; identity -> analytics
    posthog.capture(_skrot(klient["email"]), "profil", {"plec": klient["plec"]})  # EXPECT: contact -> analytics [hash]; demographic -> analytics
    mp.people_set(str(klient["id"]), {"$phone": klient["telefon"]})  # EXPECT: contact -> analytics
    mp.track(str(klient["id"]), "Profil odswiezony", {"zrodlo": "raporty"})  # EXPECT-NONE


def zglos_raport(nazwa, liczba, *args):
    posthog.capture("system", "raport", {"nazwa": nazwa, "liczba": liczba, "dodatkowe": list(args)})  # EXPECT-NONE


def uruchom(klient_id):
    conn = polacz()
    conn_pymysql = polacz_pymysql()
    try:
        klient = klient_po_id(conn, klient_id)
        if klient is None:
            return
        identyfikuj(klient)
        zglos_zakup(klient, 199.99)
        for wpis in logowania(conn_pymysql, klient_id):
            zglos_logowanie(klient_id, wpis)
        zglos_raport("dzienny", 3, "csv", 0.42)
        if len(sys.argv) > 2:
            print(klient[sys.argv[2]])  # EXPECT-GAP
    finally:
        conn.close()
        conn_pymysql.close()


if __name__ == "__main__":
    uruchom(int(sys.argv[1]))
