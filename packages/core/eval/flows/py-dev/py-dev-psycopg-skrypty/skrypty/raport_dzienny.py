import logging
import os
import sys

import psycopg2
import requests
from psycopg2.extras import RealDictCursor

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("raport_dzienny")

KSIEGOWOSC_URL = "https://api.ksiegowoscplus.example/v2/raporty"


def polacz():
    return psycopg2.connect(os.environ.get("DATABASE_URL", "dbname=sklep"))


def nowi_klienci(conn):
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT * FROM klienci WHERE utworzono::date = current_date")
        klienci = cur.fetchall()
    logger.info("nowych klientow dzisiaj: %d", len(klienci))  # EXPECT-NONE
    for klient in klienci:
        logger.info("nowy klient: %s %s, ur. %s", klient["imie"], klient["nazwisko"], klient["data_urodzenia"])  # EXPECT: identity -> log; demographic -> log
        logger.debug(f"kontakt: {klient['email']} / {klient['telefon']}")  # EXPECT: contact -> log
    return klienci


def sprzedaz(conn):
    cur = conn.cursor()
    cur.execute("SELECT count(*), coalesce(sum(kwota), 0) FROM zamowienia WHERE utworzono::date = current_date")
    liczba, suma = cur.fetchone()
    cur.close()
    logger.info("zamowien: %s, obrot: %s", liczba, suma)  # EXPECT-NONE
    return liczba, suma


def najwiekszy_klient(conn):
    cur = conn.cursor()
    cur.execute(
        "SELECT k.id, k.nazwisko, k.email, sum(z.kwota) AS razem "
        "FROM klienci k JOIN zamowienia z ON z.klient_id = k.id "
        "GROUP BY k.id, k.nazwisko, k.email ORDER BY razem DESC LIMIT 1"
    )
    wiersz = cur.fetchone()
    cur.close()
    if not wiersz:
        return None
    klient_id, nazwisko, email, razem = wiersz
    logger.info("najwiekszy klient: id=%s, razem %s", klient_id, razem)  # EXPECT-NONE
    print(f"Najwiekszy klient: {nazwisko}")  # EXPECT: identity -> log
    return email


def zglos_do_ksiegowosci(liczba, suma, email_vip):
    ladunek = {"zamowien": liczba, "obrot": str(suma)}
    requests.post(KSIEGOWOSC_URL, json=ladunek, timeout=10)  # EXPECT-NONE
    if email_vip:
        requests.post(KSIEGOWOSC_URL + "/vip", json={"email": email_vip}, timeout=10)  # EXPECT: contact -> http


def podglad_kolumny(conn, nazwa):
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT * FROM klienci ORDER BY id LIMIT 5")
        for wiersz in cur.fetchall():
            print(wiersz[nazwa])  # EXPECT-GAP


def main():
    conn = polacz()
    try:
        nowi_klienci(conn)
        liczba, suma = sprzedaz(conn)
        zglos_do_ksiegowosci(liczba, suma, najwiekszy_klient(conn))
        if len(sys.argv) > 1:
            podglad_kolumny(conn, sys.argv[1])
    finally:
        conn.close()


if __name__ == "__main__":
    main()
