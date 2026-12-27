from datetime import datetime

from sqlmodel import Field, SQLModel


class Odbiorca(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    imie_nazwisko: str
    telefon: str
    email: str
    ulica: str
    kod_pocztowy: str
    miasto: str


class Paczka(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    odbiorca_id: int = Field(foreign_key="odbiorca.id")
    numer: str = Field(index=True, unique=True)
    status: str = "przyjeta"
    kwota: float = 0.0


class Zdarzenie(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    paczka_id: int = Field(foreign_key="paczka.id")
    status: str
    telefon: str
    created_at: datetime = Field(default_factory=datetime.utcnow)
