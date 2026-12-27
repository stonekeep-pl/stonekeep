import functools
import logging
import os
import time

import mysql.connector
import pymysql
import pymysql.cursors

logger = logging.getLogger("raporty.baza")


def polacz():
    return mysql.connector.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "sklep"),
        password=os.environ.get("DB_HASLO", ""),
        database="sklep",
    )


def polacz_pymysql():
    return pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "sklep"),
        password=os.environ.get("DB_HASLO", ""),
        database="sklep",
        cursorclass=pymysql.cursors.DictCursor,
    )


def mierz_czas(funkcja):
    @functools.wraps(funkcja)
    def opakowanie(*args, **kwargs):
        start = time.perf_counter()
        try:
            return funkcja(*args, **kwargs)
        finally:
            logger.debug("%s trwalo %.3f s", funkcja.__name__, time.perf_counter() - start)  # EXPECT-NONE

    return opakowanie


def klienci_strumieniem(conn, rozmiar=100):
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT id, imie, nazwisko, email, telefon, miasto FROM klienci ORDER BY id")
        while True:
            partia = cur.fetchmany(rozmiar)
            if not partia:
                break
            for wiersz in partia:
                yield wiersz
    finally:
        cur.close()


@mierz_czas
def klient_po_id(conn, klient_id):
    cur = conn.cursor(dictionary=True)
    cur.execute(
        "SELECT id, imie, nazwisko, email, telefon, miasto, data_urodzenia, plec FROM klienci WHERE id = %s",
        (klient_id,),
    )
    wiersz = cur.fetchone()
    cur.close()
    if wiersz is None:
        logger.warning("brak klienta o id %s", klient_id)  # EXPECT-NONE
    return wiersz


def logowania(conn_pymysql, klient_id, limit=10):
    with conn_pymysql.cursor() as cur:
        cur.execute(
            "SELECT ip, user_agent, kiedy FROM logowania WHERE klient_id = %s ORDER BY kiedy DESC LIMIT %s",
            (klient_id, limit),
        )
        wiersze = cur.fetchall()
    logger.info("pobrano %d logowan klienta %s", len(wiersze), klient_id)  # EXPECT-NONE
    return wiersze


def zapisz_do_archiwum(conn, klient_id):
    wiersz = klient_po_id(conn, klient_id)
    if wiersz is None:
        return False
    cur = conn.cursor()
    cur.execute(  # EXPECT: contact -> storage; location -> storage
        "INSERT INTO archiwum_klientow (klient_id, email, miasto) VALUES (%s, %s, %s)",
        (wiersz["id"], wiersz["email"], wiersz["miasto"]),
    )
    conn.commit()
    cur.close()
    logger.info("klient %s trafil do archiwum", klient_id)  # EXPECT-NONE
    return True
