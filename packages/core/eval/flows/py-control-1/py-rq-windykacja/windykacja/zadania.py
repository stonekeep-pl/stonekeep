import logging
import os

import psycopg

from .kanaly import kanal_dla, uruchom_kanal, wyslij_email, wyslij_sms

logger = logging.getLogger("windykacja.zadania")

DSN = os.environ.get("DATABASE_URL", "postgresql://localhost/windykacja")

ZAPYTANIE = """
    SELECT n.numer, n.kwota, d.imie, d.nazwisko, d.email, d.telefon
    FROM naleznosci n
    JOIN dluznicy d ON d.id = n.dluznik_id
    WHERE n.id = %s
"""


def wyslij_wezwanie(naleznosc_id: int) -> None:
    with psycopg.connect(DSN) as conn:
        with conn.cursor() as cur:
            cur.execute(ZAPYTANIE, (naleznosc_id,))
            numer, kwota, imie, nazwisko, email, telefon = cur.fetchone()
            match kanal_dla(kwota):
                case "sms":
                    wyslij_sms(telefon, f"Przypominamy o platnosci {numer}: {kwota} PLN")
                case "email":
                    wyslij_email(email, imie, numer, kwota)
                case _:
                    logger.info("Naleznosc %s ponizej progu, bez wezwania", numer)  # EXPECT-NONE
                    return
            cur.execute(  # EXPECT-NONE
                "INSERT INTO wezwania (naleznosc_id, status) VALUES (%s, %s)",
                (naleznosc_id, "wyslane"),
            )
    logger.info("Wezwanie %s wyslane do %s %s", numer, imie, nazwisko)  # EXPECT: identity -> log


def ponow_wezwanie(naleznosc_id: int, kanal: str) -> None:
    with psycopg.connect(DSN) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT d.telefon, n.numer FROM naleznosci n JOIN dluznicy d ON d.id = n.dluznik_id WHERE n.id = %s",
                (naleznosc_id,),
            )
            telefon, numer = cur.fetchone()
    uruchom_kanal(kanal, telefon, f"Ponowne wezwanie do zaplaty {numer}")
    logger.info("Ponowiono wezwanie %s kanalem %s", numer, kanal)  # EXPECT-NONE
