import uuid
from typing import Optional

import typer
from sqlmodel import Session, select

from .models import Klient, Produkt, Zamowienie, engine

app = typer.Typer(help="Obsluga magazynu sklepu")


@app.command()
def dodaj_klienta(
    imie: str,
    nazwisko: str,
    email: str,
    ulica: str,
    miasto: str,
    kod_pocztowy: str,
    telefon: Optional[str] = None,
):
    klient = Klient(
        imie=imie,
        nazwisko=nazwisko,
        email=email,
        telefon=telefon,
        ulica=ulica,
        miasto=miasto,
        kod_pocztowy=kod_pocztowy,
    )
    with Session(engine) as session:
        session.add(klient)  # EXPECT: identity -> storage; contact -> storage; location -> storage
        session.commit()
        session.refresh(klient)
    print(f"Dodano klienta nr {klient.id}")  # EXPECT-NONE


@app.command()
def pokaz(klient_id: int):
    with Session(engine) as session:
        klient = session.get(Klient, klient_id)
    if klient is None:
        print("Brak klienta", klient_id)  # EXPECT-NONE
        raise typer.Exit(code=1)
    print(f"{klient.imie} {klient.nazwisko} <{klient.email}>")  # EXPECT: identity -> log; contact -> log
    print(f"Adres: {klient.ulica}, {klient.kod_pocztowy} {klient.miasto}")  # EXPECT: location -> log


@app.command()
def stan(sku: str):
    with Session(engine) as session:
        produkt = session.exec(select(Produkt).where(Produkt.sku == sku)).first()
    if produkt is None:
        print("Nieznany produkt", sku)  # EXPECT-NONE
        raise typer.Exit(code=1)
    print(f"{produkt.nazwa}: {produkt.stan} szt. po {produkt.cena:.2f} zl")  # EXPECT-NONE


@app.command()
def zamow(klient_id: int, sku: str, ilosc: int = 1):
    with Session(engine) as session:
        produkt = session.exec(select(Produkt).where(Produkt.sku == sku)).one()
        zamowienie = Zamowienie(
            klient_id=klient_id,
            produkt_id=produkt.id,
            numer="MG-" + uuid.uuid4().hex[:6].upper(),
            ilosc=ilosc,
        )
        session.add(zamowienie)  # EXPECT-NONE
        produkt.stan -= ilosc
        session.add(produkt)  # EXPECT-NONE
        session.commit()
        print(f"Przyjeto zamowienie {zamowienie.numer} na {ilosc} szt.")  # EXPECT-NONE
        if (klient := session.get(Klient, klient_id)) and klient.telefon:
            print(f"SMS na numer {klient.telefon}: zamowienie {zamowienie.numer} przyjete")  # EXPECT: contact -> log


@app.command()
def lista(status: str = "nowe"):
    with Session(engine) as session:
        zamowienia = session.exec(select(Zamowienie).where(Zamowienie.status == status)).all()
    match len(zamowienia):
        case 0:
            print("Brak zamowien")  # EXPECT-NONE
        case 1:
            print("Jedno zamowienie:", zamowienia[0].numer)  # EXPECT-NONE
        case liczba:
            print(f"{liczba} zamowien w statusie {status}")  # EXPECT-NONE


@app.command()
def pole(klient_id: int, nazwa: str):
    with Session(engine) as session:
        klient = session.get(Klient, klient_id)
    print(getattr(klient, nazwa))  # EXPECT-GAP


if __name__ == "__main__":
    app()
