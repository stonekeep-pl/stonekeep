import csv
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Klient
from ..schemas import KlientIn, KlientOut
from ..zadania import powitaj_klienta

router = APIRouter(prefix="/klienci", tags=["klienci"])
logger = logging.getLogger("sklep.klienci")


@router.post("/", response_model=KlientOut, status_code=201)
def dodaj_klienta(body: KlientIn, background: BackgroundTasks, session: Session = Depends(get_db)):
    logger.info("nowy klient: %s", body.email)  # EXPECT: contact -> log
    logger.debug("dane po walidacji: %s", body.model_dump())  # EXPECT: identity -> log; contact -> log; government_id -> log
    klient = Klient(
        imie=body.imie,
        nazwisko=body.nazwisko,
        email=body.email,
        telefon=body.telefon,
        pesel=body.pesel,
    )
    session.add(klient)  # EXPECT: identity -> storage; contact -> storage; government_id -> storage
    session.commit()
    session.refresh(klient)
    logger.info("klient zapisany pod id %d", klient.id)  # EXPECT-NONE
    background.add_task(powitaj_klienta, klient.id)
    return klient


@router.get("/", response_model=list[KlientOut])
def lista(aktywni: bool = True, session: Session = Depends(get_db)):
    klienci = session.execute(select(Klient).where(Klient.aktywny == aktywni)).scalars().all()
    logger.info("lista klientow: %d", len(klienci))  # EXPECT-NONE
    for klient in klienci:
        logger.debug("klient %d: %s", klient.id, klient.telefon)  # EXPECT: contact -> log
    return klienci


@router.get("/eksport/pesel")
def eksport_pesel(session: Session = Depends(get_db)):
    wiersze = session.execute(select(Klient.id, Klient.pesel).where(Klient.pesel.is_not(None))).all()
    with open("pesele.csv", "w", newline="", encoding="utf-8") as plik:
        writer = csv.writer(plik)
        writer.writerow(["id", "pesel"])  # EXPECT-NONE
        for klient_id, pesel in wiersze:
            writer.writerow([klient_id, pesel])  # EXPECT: government_id -> export
    logger.info("wyeksportowano %d wierszy", len(wiersze))  # EXPECT-NONE
    return {"wiersze": len(wiersze)}


@router.post("/hurt")
async def import_hurtowy(request: Request):
    dane = await request.json()
    logger.info("import hurtowy: %s", dane)  # EXPECT-REVIEW: log
    return {"przyjeto": True}


@router.get("/{klient_id}", response_model=KlientOut)
def pobierz(klient_id: int, session: Session = Depends(get_db)):
    klient = session.get(Klient, klient_id)
    if klient is None:
        logger.warning("nie znaleziono klienta %d", klient_id)  # EXPECT-NONE
        raise HTTPException(status_code=404, detail="Brak klienta")
    logger.info("odczyt danych: %s %s", klient.imie, klient.nazwisko)  # EXPECT: identity -> log
    return klient


@router.get("/{klient_id}/pole/{nazwa}")
def pole(klient_id: int, nazwa: str, session: Session = Depends(get_db)):
    klient = session.get(Klient, klient_id)
    logger.info("pole %s = %s", nazwa, getattr(klient, nazwa))  # EXPECT-GAP
    return {"ok": True}


@router.get("/{klient_id}/urodziny")
def urodziny(klient_id: int, session: Session = Depends(get_db)):
    data = session.scalars(select(Klient.data_urodzenia).where(Klient.id == klient_id)).first()
    if data is None:
        logger.info("klient %d nie podal daty urodzenia", klient_id)  # EXPECT-NONE
        return {"data": None}
    logger.info("urodziny klienta %d: %s", klient_id, data)  # EXPECT: demographic -> log
    return {"data": data.isoformat()}
