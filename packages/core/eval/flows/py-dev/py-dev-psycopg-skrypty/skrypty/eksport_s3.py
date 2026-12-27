import csv
import json
import os
import sys

import boto3
import psycopg
from psycopg.rows import dict_row

KUBELEK = os.environ.get("KUBELEK_RAPORTOW", "sklep-raporty")


def eksport_klientow(conn, s3):
    with conn.cursor() as cur:
        cur.execute("SELECT id, imie, nazwisko, email FROM klienci ORDER BY id")
        wiersze = cur.fetchall()
    linie = [f"{w[0]};{w[1]};{w[2]};{w[3]}" for w in wiersze]
    s3.put_object(Bucket=KUBELEK, Key="eksport/klienci.csv", Body="\n".join(linie).encode("utf-8"))  # EXPECT: identity -> http; contact -> http
    print("wyeksportowano klientow:", len(wiersze))  # EXPECT-NONE


def eksport_statystyk(conn, s3):
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SELECT status, count(*) AS liczba, sum(kwota) AS suma FROM zamowienia GROUP BY status")
        statystyki = cur.fetchall()
    s3.put_object(Bucket=KUBELEK, Key="eksport/statystyki.json", Body=json.dumps(statystyki, default=str))  # EXPECT-NONE
    for pozycja in statystyki:
        print(pozycja["status"], pozycja["liczba"])  # EXPECT-NONE


def kopia_adresow(conn, katalog):
    sciezka = os.path.join(katalog, "adresy.csv")
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "SELECT k.nazwisko, a.ulica, a.miasto, a.kod_pocztowy "
            "FROM klienci k JOIN adresy a ON a.klient_id = k.id"
        )
        with open(sciezka, "w", newline="", encoding="utf-8") as plik:
            writer = csv.DictWriter(plik, fieldnames=["nazwisko", "ulica", "miasto", "kod_pocztowy"])
            writer.writeheader()  # EXPECT-NONE
            for wiersz in cur:
                writer.writerow(wiersz)  # EXPECT: identity -> export; location -> export


def zwroty_do_banku(conn, plik_wyjsciowy):
    with conn.cursor() as cur:
        cur.execute("SELECT id, iban, kwota FROM zwroty WHERE status = 'oczekuje'")
        while partia := cur.fetchmany(50):
            for zwrot_id, iban, kwota in partia:
                plik_wyjsciowy.write(f"{zwrot_id},{iban},{kwota}\n")  # EXPECT: financial -> export


def przyklad_pesel(conn):
    wiersz = conn.execute("SELECT pesel FROM klienci WHERE pesel IS NOT NULL LIMIT 1").fetchone()
    if wiersz is None:
        print("brak numerow pesel w bazie")  # EXPECT-NONE
        return
    print("przykladowy pesel:", wiersz[0][:2] + "*********")  # EXPECT: government_id -> log [mask]


def main():
    katalog = sys.argv[1] if len(sys.argv) > 1 else "."
    s3 = boto3.client("s3")
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        eksport_klientow(conn, s3)
        eksport_statystyk(conn, s3)
        kopia_adresow(conn, katalog)
        with open(os.path.join(katalog, "zwroty.txt"), "w", encoding="utf-8") as plik:
            zwroty_do_banku(conn, plik)
        przyklad_pesel(conn)


if __name__ == "__main__":
    main()
