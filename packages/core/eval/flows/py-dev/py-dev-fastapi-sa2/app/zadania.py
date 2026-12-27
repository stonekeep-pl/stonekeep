import hashlib
import logging

import anthropic
import httpx
from sqlalchemy import select

from .db import SessionLocal
from .models import Klient, Zamowienie

logger = logging.getLogger("sklep.zadania")
client = anthropic.Anthropic()

MODEL = "claude-haiku-4-5"
POCZTA_URL = "https://api.pocztomat.example/v1/messages"


def powitaj_klienta(klient_id: int) -> None:
    with SessionLocal() as session:
        klient = session.get(Klient, klient_id)
        wiadomosc = client.messages.create(  # EXPECT: identity -> ai
            model=MODEL,
            max_tokens=300,
            messages=[
                {"role": "user", "content": f"Napisz krotkie powitanie dla klienta o imieniu {klient.imie}."}
            ],
        )
        tekst = wiadomosc.content[0].text
        logger.info("wygenerowano powitanie, %d znakow", len(tekst))  # EXPECT-NONE
        httpx.post(POCZTA_URL, json={"to": klient.email, "subject": "Witamy w sklepie"}, timeout=10)  # EXPECT: contact -> http


def streszczenie_zamowien() -> str:
    with SessionLocal() as session:
        zamowienia = session.scalars(select(Zamowienie)).all()
        linie = [f"{z.nr_zamowienia}: {z.status}, {z.kwota} zl" for z in zamowienia]
    odp = client.messages.create(  # EXPECT-NONE
        model=MODEL,
        max_tokens=500,
        messages=[{"role": "user", "content": "Podsumuj zamowienia:\n" + "\n".join(linie)}],
    )
    return odp.content[0].text


async def sprawdz_adres(zamowienie: Zamowienie) -> str:
    asynchroniczny = anthropic.AsyncAnthropic()
    adres = f"{zamowienie.ulica}, {zamowienie.kod_pocztowy} {zamowienie.miasto}"
    odp = await asynchroniczny.messages.create(  # EXPECT: location -> ai
        model=MODEL,
        max_tokens=100,
        messages=[{"role": "user", "content": f"Czy to poprawny polski adres? {adres}"}],
    )
    logger.info("weryfikacja adresu zamowienia %s zakonczona", zamowienie.nr_zamowienia)  # EXPECT-NONE
    return odp.content[0].text


def anonimizuj_nieaktywnych() -> int:
    with SessionLocal() as session:
        nieaktywni = session.execute(select(Klient).where(Klient.aktywny.is_(False))).scalars().all()
        for klient in nieaktywni:
            skrot = hashlib.sha256(klient.email.encode("utf-8")).hexdigest()
            logger.info("anonimizacja rekordu %s", skrot)  # EXPECT: contact -> log [hash]
    logger.info("zanonimizowano %d rekordow", len(nieaktywni))  # EXPECT-NONE
    return len(nieaktywni)
