import csv
import logging

from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .ai import sklasyfikuj, zaproponuj_odpowiedz
from .db import get_session
from .models import Klient, Reklamacja
from .schemas import NowaReklamacja, NowyKlient
from .serwis import powiadom_serwis

app = FastAPI(title="Reklamacje")
logger = logging.getLogger("reklamacje")

ARCHIWUM = "archiwum/zamkniete.csv"


@app.post("/klienci", status_code=201)
def dodaj_klienta(body: NowyKlient, session: Session = Depends(get_session)):
    klient = Klient(
        imie=body.imie,
        nazwisko=body.nazwisko,
        email=body.email,
        telefon=body.telefon,
        adres=body.adres,
    )
    session.add(klient)  # EXPECT: identity -> storage; contact -> storage; location -> storage
    session.commit()
    return {"id": klient.id}


@app.post("/reklamacje", status_code=201)
async def zglos(body: NowaReklamacja, session: Session = Depends(get_session)):
    klient = session.execute(select(Klient).where(Klient.email == body.email)).scalars().first()
    if klient is None:
        logger.warning("Reklamacja od nieznanego klienta: %s, tel. %s", body.email, body.telefon)  # EXPECT: contact -> log
        raise HTTPException(status_code=404, detail="Nie znaleziono klienta")
    rekl = Reklamacja(
        klient_id=klient.id,
        numer_zamowienia=body.numer_zamowienia,
        sku=body.sku,
        opis=body.opis,
        status="nowa",
    )
    session.add(rekl)  # EXPECT-NONE
    session.commit()
    kategoria = await sklasyfikuj(body.opis, body.sku)
    await powiadom_serwis(klient, rekl)
    logger.info("Reklamacja %s do zamowienia %s, kategoria %s", rekl.id, body.numer_zamowienia, kategoria)  # EXPECT-NONE
    return {"id": rekl.id, "kategoria": kategoria}


@app.get("/reklamacje/{reklamacja_id}/odpowiedz")
async def odpowiedz(reklamacja_id: int, session: Session = Depends(get_session)):
    rekl = session.get(Reklamacja, reklamacja_id)
    if rekl is None:
        raise HTTPException(status_code=404, detail="Brak reklamacji")
    tekst = await zaproponuj_odpowiedz(rekl.klient, rekl)
    logger.debug("Wygenerowano odpowiedz (%d znakow) dla reklamacji %s", len(tekst), rekl.id)  # EXPECT-NONE
    return {"tekst": tekst}


@app.post("/reklamacje/{reklamacja_id}/zamknij")
def zamknij(reklamacja_id: int, session: Session = Depends(get_session)):
    rekl = session.get(Reklamacja, reklamacja_id)
    if rekl is None:
        raise HTTPException(status_code=404, detail="Brak reklamacji")
    rekl.status = "zamknieta"
    session.commit()
    klient = rekl.klient
    wiersz = [rekl.id, rekl.numer_zamowienia, klient.nazwisko, klient.telefon[-3:]]
    with open(ARCHIWUM, "a", newline="", encoding="utf-8") as f:
        csv.writer(f).writerow(wiersz)  # EXPECT: identity -> export; contact -> export [mask]
    return {"ok": True}


@app.get("/klienci/{klient_id}/pole")
def pole_klienta(klient_id: int, pole: str, session: Session = Depends(get_session)):
    klient = session.get(Klient, klient_id)
    wartosc = getattr(klient, pole)  # EXPECT-GAP
    logger.info("Odczyt pola %s klienta %s", pole, klient_id)  # EXPECT-NONE
    return {pole: wartosc}
