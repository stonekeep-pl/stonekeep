import logging
import sys

import psycopg2.extras
import requests

from db import polacz
from mailing import DOSTAWCA_URL

logger = logging.getLogger("newsletter.kampania")

SZABLON = "Czesc {imie}! Sprawdz nowosci z kampanii {numer} w naszym sklepie."


def wyslij_kampanie(numer: str) -> int:
    with polacz() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SELECT id, email, imie, adres_ip FROM subskrybenci WHERE status = 'aktywny'")
        odbiorcy = cur.fetchall()
    sesja = requests.Session()
    wyslane = 0
    for o in odbiorcy:
        tresc = SZABLON.format(imie=o["imie"], numer=numer)
        odp = sesja.post(DOSTAWCA_URL + "/wyslij", json={"do": o["email"], "tresc": tresc})  # EXPECT: contact -> http; identity -> http
        if odp.status_code == 429:
            logger.warning("Limit dostawcy przy subskrybencie %s z adresu %s", o["id"], o["adres_ip"])  # EXPECT: online_identifier -> log
            break
        wyslane += 1
    print(f"Kampania {numer}: wyslano {wyslane} z {len(odbiorcy)}")  # EXPECT-NONE
    with polacz() as conn, conn.cursor() as cur:
        cur.execute(  # EXPECT-NONE
            "INSERT INTO kampanie (numer, status, liczba) VALUES (%s, %s, %s)",
            (numer, "wyslana", wyslane),
        )
    return wyslane


if __name__ == "__main__":
    wyslij_kampanie(sys.argv[1])
