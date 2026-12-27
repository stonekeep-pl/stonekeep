import logging
import uuid

from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, create_engine, select

from .models import Odbiorca, Paczka, Zdarzenie
from .powiadomienia import wyslij_sms, zglos_status
from .szyfr import zaszyfruj

app = FastAPI(title="Kurier lokalny")
logger = logging.getLogger("kurier")
engine = create_engine("sqlite:///kurier.db")


class NadaniePaczki(BaseModel):
    imie_nazwisko: str
    telefon: str
    email: str
    ulica: str
    kod_pocztowy: str
    miasto: str
    kwota: float = 0.0


def get_session():
    with Session(engine) as session:
        yield session


@app.post("/paczki", status_code=201)
def nadaj(body: NadaniePaczki, session: Session = Depends(get_session)):
    odbiorca = Odbiorca(
        imie_nazwisko=body.imie_nazwisko,
        telefon=body.telefon,
        email=body.email,
        ulica=body.ulica,
        kod_pocztowy=body.kod_pocztowy,
        miasto=body.miasto,
    )
    session.add(odbiorca)  # EXPECT: identity -> storage; contact -> storage; location -> storage
    session.commit()
    session.refresh(odbiorca)
    paczka = Paczka(odbiorca_id=odbiorca.id, numer=uuid.uuid4().hex[:12], status="przyjeta", kwota=body.kwota)
    session.add(paczka)  # EXPECT-NONE
    session.commit()
    logger.info("Przyjeto paczke %s, kod doreczenia %s", paczka.numer, body.kod_pocztowy)  # EXPECT: location -> log
    return {"numer": paczka.numer}


@app.get("/paczki/{numer}")
def status_paczki(numer: str, session: Session = Depends(get_session)):
    paczka = session.exec(select(Paczka).where(Paczka.numer == numer)).first()
    if paczka is None:
        raise HTTPException(status_code=404, detail="Nie ma takiej paczki")
    logger.info("Sprawdzono status paczki %s: %s", paczka.numer, paczka.status)  # EXPECT-NONE
    return {"numer": paczka.numer, "status": paczka.status}


@app.post("/paczki/{numer}/doreczenie")
async def doreczenie(numer: str, session: Session = Depends(get_session)):
    paczka = session.exec(select(Paczka).where(Paczka.numer == numer)).first()
    if paczka is None:
        raise HTTPException(status_code=404, detail="Nie ma takiej paczki")
    odbiorca = session.get(Odbiorca, paczka.odbiorca_id)
    paczka.status = "doreczona"
    session.add(paczka)  # EXPECT-NONE
    session.add(Zdarzenie(paczka_id=paczka.id, status="doreczona", telefon=zaszyfruj(odbiorca.telefon)))  # EXPECT: contact -> storage [encrypt]
    session.commit()
    await wyslij_sms(odbiorca, f"Paczka {paczka.numer} zostala doreczona.")
    await zglos_status(paczka)
    return {"status": paczka.status}
