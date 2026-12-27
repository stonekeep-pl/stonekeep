import csv
import importlib
import logging
import os

import anthropic
import psycopg
from psycopg.rows import dict_row

logger = logging.getLogger("windykacja.raporty")

DSN = os.environ.get("DATABASE_URL", "postgresql://localhost/windykacja")
klient_ai = anthropic.Anthropic()


def raport_dla_banku(sciezka: str) -> int:
    with psycopg.connect(DSN, row_factory=dict_row) as conn:
        wiersze = conn.execute(
            "SELECT d.pesel, d.nr_konta, d.adres, n.numer, n.kwota "
            "FROM dluznicy d JOIN naleznosci n ON n.dluznik_id = d.id WHERE n.status = 'sad'"
        ).fetchall()
    with open(sciezka, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["numer", "kwota", "pesel", "rachunek"])  # EXPECT-NONE
        for r in wiersze:
            w.writerow([r["numer"], r["kwota"], r["pesel"], r["nr_konta"]])  # EXPECT: government_id -> export; financial -> export
    suma = sum(r["kwota"] for r in wiersze)
    logger.info("Raport dla banku: %d pozycji, suma %s", len(wiersze), suma)  # EXPECT-NONE
    return len(wiersze)


def eksporter(nazwa_formatu: str):
    modul = importlib.import_module(f"windykacja.formaty.{nazwa_formatu}")  # EXPECT-GAP
    return modul.zapisz


def notatka_dla_negocjatora(dluznik_id: int) -> str:
    with psycopg.connect(DSN, row_factory=dict_row) as conn:
        d = conn.execute("SELECT imie, nazwisko, adres FROM dluznicy WHERE id = %s", (dluznik_id,)).fetchone()
        naleznosci = conn.execute(
            "SELECT numer, kwota, status FROM naleznosci WHERE dluznik_id = %s", (dluznik_id,)
        ).fetchall()
    opis = "\n".join(f"{n['numer']}: {n['kwota']} PLN ({n['status']})" for n in naleznosci)
    odp = klient_ai.messages.create(  # EXPECT-NONE
        model="claude-sonnet-4-5",
        max_tokens=400,
        messages=[{"role": "user", "content": f"Podsumuj zadluzenie w trzech zdaniach:\n{opis}"}],
    )
    notatka = odp.content[0].text
    with open(f"notatki/{dluznik_id}.txt", "w", encoding="utf-8") as f:
        f.write(f"{d['imie']} {d['nazwisko']}, {d['adres']}\n\n{notatka}")  # EXPECT: identity -> export; location -> export
    return notatka


def eksport_dluznikow(nazwa_formatu: str, sciezka: str) -> None:
    with psycopg.connect(DSN, row_factory=dict_row) as conn:
        dluznicy = conn.execute("SELECT id, imie, nazwisko, pesel, telefon FROM dluznicy").fetchall()
    zapisz = eksporter(nazwa_formatu)
    zapisz(dluznicy, sciezka)
    logger.info("Eksport dluznikow w formacie %s: %d rekordow", nazwa_formatu, len(dluznicy))  # EXPECT-NONE
