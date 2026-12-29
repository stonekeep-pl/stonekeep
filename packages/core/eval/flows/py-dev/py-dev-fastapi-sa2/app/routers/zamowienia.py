import json
import logging
import uuid

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Klient, Zamowienie
from ..schemas import ZamowienieIn, ZmianaStatusu

router = APIRouter(prefix="/zamowienia", tags=["zamowienia"])
logger = logging.getLogger("sklep.zamowienia")

PLATNOSCI_URL = "https://api.szybkieplatnosci.example/v3/charges"
KURIER_URL = "https://api.kurierpolska.example/v1/parcels"


@router.post("/", status_code=201)
async def zloz(body: ZamowienieIn, session: Session = Depends(get_db)):
    klient = session.get(Klient, body.klient_id)
    zamowienie = Zamowienie(
        klient_id=body.klient_id,
        nr_zamowienia="ZA-" + uuid.uuid4().hex[:8].upper(),
        kwota=body.kwota,
        ulica=body.ulica,
        miasto=body.miasto,
        kod_pocztowy=body.kod_pocztowy,
    )
    session.add(zamowienie)  # EXPECT: location -> storage
    session.commit()
    async with httpx.AsyncClient(timeout=10) as client:
        platnosc = {"amount": str(body.kwota), "email": klient.email, "description": zamowienie.nr_zamowienia}
        odp = await client.post(PLATNOSCI_URL, json=platnosc)  # EXPECT: contact -> http
        logger.info("platnosc dla %s: kod %s", zamowienie.nr_zamowienia, odp.status_code)  # EXPECT-NONE
        paczka = {
            "name": f"{klient.imie} {klient.nazwisko}",
            "street": zamowienie.ulica,
            "city": zamowienie.miasto,
            "zip": zamowienie.kod_pocztowy,
        }
        await client.post(KURIER_URL, json=paczka)  # EXPECT: identity -> http; location -> http
    return {"nr_zamowienia": zamowienie.nr_zamowienia}


@router.get("/{zamowienie_id}/sledzenie")
async def sledzenie(zamowienie_id: int, session: Session = Depends(get_db)):
    zamowienie = session.scalars(select(Zamowienie).where(Zamowienie.id == zamowienie_id)).first()
    async with httpx.AsyncClient(timeout=10) as client:
        odp = await client.get(f"{KURIER_URL}/{zamowienie.nr_zamowienia}")  # EXPECT-NONE
    logger.info("zamowienie %s: status %s", zamowienie.nr_zamowienia, zamowienie.status)  # EXPECT-NONE
    return odp.json()


@router.patch("/{zamowienie_id}")
def zmien_status(zamowienie_id: int, body: ZmianaStatusu, session: Session = Depends(get_db)):
    zamowienie = session.get(Zamowienie, zamowienie_id)
    zamowienie.status = body.status
    session.commit()
    logger.info("zamowienie %s -> %s", zamowienie.nr_zamowienia, body.status)  # EXPECT-NONE
    if body.status == "wyslane":
        logger.info("powiadomienie o wysylce dla %s", zamowienie.klient.email)  # EXPECT: contact -> log
    return {"status": zamowienie.status}


@router.get("/raport/dzienny")
def raport(session: Session = Depends(get_db)):
    zamowienia = session.scalars(select(Zamowienie).where(Zamowienie.status == "nowe")).all()
    wiersze = [{"nr_zamowienia": z.nr_zamowienia, "kwota": str(z.kwota), "nazwisko": z.klient.nazwisko} for z in zamowienia]
    with open("raport.json", "w", encoding="utf-8") as plik:
        json.dump(wiersze, plik, ensure_ascii=False)  # EXPECT: identity -> export
    podsumowanie = {"liczba": len(zamowienia), "suma": str(sum(z.kwota for z in zamowienia))}
    with open("podsumowanie.json", "w", encoding="utf-8") as plik:
        json.dump(podsumowanie, plik)  # EXPECT-NONE
    return podsumowanie
