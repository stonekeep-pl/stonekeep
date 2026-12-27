from dataclasses import dataclass
from pathlib import Path

from sqlmodel import Session, select

from .models import Odbiorca, Paczka


@dataclass
class Etykieta:
    numer: str
    linia1: str
    linia2: str

    def tekst(self) -> str:
        return f"{self.numer}\n{self.linia1}\n{self.linia2}\n"


def zbuduj_etykiete(paczka: Paczka, odbiorca: Odbiorca) -> Etykieta:
    return Etykieta(
        numer=paczka.numer,
        linia1=odbiorca.imie_nazwisko,
        linia2=f"{odbiorca.ulica}, {odbiorca.kod_pocztowy} {odbiorca.miasto}",
    )


def drukuj_etykiety(session: Session, katalog: Path) -> int:
    paczki = session.exec(select(Paczka).where(Paczka.status == "przyjeta")).all()
    for paczka in paczki:
        odbiorca = session.get(Odbiorca, paczka.odbiorca_id)
        etykieta = zbuduj_etykiete(paczka, odbiorca)
        with open(katalog / f"{paczka.numer}.txt", "w", encoding="utf-8") as f:
            f.write(etykieta.tekst())  # EXPECT: identity -> export; location -> export
    print(f"Wydrukowano {len(paczki)} etykiet")  # EXPECT-NONE
    with open(katalog / "manifest.txt", "w", encoding="utf-8") as f:
        f.write("\n".join(p.numer for p in paczki))  # EXPECT-NONE
    return len(paczki)
