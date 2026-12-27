from typing import Optional

from sqlmodel import Field, SQLModel, create_engine

engine = create_engine("sqlite:///magazyn.db")


class Klient(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    imie: str
    nazwisko: str
    email: str = Field(index=True, unique=True)
    telefon: Optional[str] = None
    ulica: str
    miasto: str
    kod_pocztowy: str = Field(max_length=6)


class Produkt(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    sku: str = Field(index=True, unique=True)
    nazwa: str
    stan: int = 0
    cena: float = 0.0


class Zamowienie(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    klient_id: int = Field(foreign_key="klient.id")
    produkt_id: int = Field(foreign_key="produkt.id")
    numer: str = Field(index=True)
    ilosc: int = 1
    status: str = "nowe"


def utworz_tabele() -> None:
    SQLModel.metadata.create_all(engine)
