import csv
import json
from pathlib import Path

from sqlmodel import Session, select

from .models import Klient, Produkt, engine


def eksport_klientow_csv(sciezka: Path) -> int:
    with Session(engine) as session:
        klienci = session.exec(select(Klient)).all()
    with sciezka.open("w", newline="", encoding="utf-8") as plik:
        writer = csv.DictWriter(plik, fieldnames=["id", "imie", "nazwisko", "email"])
        writer.writeheader()  # EXPECT-NONE
        for klient in klienci:
            writer.writerow(  # EXPECT: identity -> export; contact -> export
                {
                    "id": klient.id,
                    "imie": klient.imie,
                    "nazwisko": klient.nazwisko,
                    "email": klient.email,
                }
            )
    return len(klienci)


def eksport_produktow_csv(sciezka: Path) -> None:
    with Session(engine) as session:
        produkty = session.exec(select(Produkt)).all()
    with sciezka.open("w", newline="", encoding="utf-8") as plik:
        writer = csv.writer(plik, delimiter=";")
        writer.writerow(["sku", "nazwa", "stan"])  # EXPECT-NONE
        for produkt in produkty:
            writer.writerow([produkt.sku, produkt.nazwa, produkt.stan])  # EXPECT-NONE


def eksport_kontaktow_json(sciezka: Path) -> None:
    with Session(engine) as session:
        klienci = session.exec(select(Klient)).all()
    dane = [{"email": k.email, "miasto": k.miasto} for k in klienci]
    with sciezka.open("w", encoding="utf-8") as plik:
        json.dump(dane, plik, ensure_ascii=False, indent=2)  # EXPECT: contact -> export; location -> export


def etykiety(sciezka: Path) -> None:
    with Session(engine) as session:
        klienci = session.exec(select(Klient).order_by(Klient.nazwisko)).all()
    linie = [f"{k.imie} {k.nazwisko}\n{k.ulica}\n{k.kod_pocztowy} {k.miasto}" for k in klienci]
    sciezka.write_text("\n\n".join(linie), encoding="utf-8")  # EXPECT: identity -> export; location -> export


def niskie_stany(sciezka: Path, prog: int = 5) -> None:
    with Session(engine) as session:
        produkty = session.exec(select(Produkt)).all()
    niskie = {p.sku: p.stan for p in produkty if p.stan < prog}
    sciezka.write_text(json.dumps(niskie), encoding="utf-8")  # EXPECT-NONE


def lista_telefonow(sciezka: Path) -> None:
    with Session(engine) as session:
        klienci = session.exec(select(Klient)).all()
    numery = [k.telefon for k in klienci if k.telefon]
    with open(sciezka, "w", encoding="utf-8") as plik:
        plik.write("\n".join(numery))  # EXPECT: contact -> export
    print("zapisano numerow:", len(numery))  # EXPECT-NONE


def eksport_kolumn(sciezka: Path, kolumny: list[str]) -> None:
    with Session(engine) as session:
        klienci = session.exec(select(Klient)).all()
    with sciezka.open("w", newline="", encoding="utf-8") as plik:
        writer = csv.writer(plik)
        writer.writerow(kolumny)  # EXPECT-NONE
        for klient in klienci:
            writer.writerow([getattr(klient, kolumna) for kolumna in kolumny])  # EXPECT-GAP
