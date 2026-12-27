import os

import mysql.connector


def polacz():
    return mysql.connector.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database="sklep",
    )


def pobierz_klientow(conn) -> list[dict]:
    cur = conn.cursor(dictionary=True)
    cur.execute("SELECT id, imie, nazwisko, email, telefon, data_urodzenia FROM klienci ORDER BY id")
    return cur.fetchall()
