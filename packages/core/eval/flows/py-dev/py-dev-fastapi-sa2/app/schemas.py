from decimal import Decimal

from pydantic import BaseModel, ConfigDict


class KlientIn(BaseModel):
    imie: str
    nazwisko: str
    email: str
    telefon: str | None = None
    pesel: str | None = None


class KlientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    imie: str
    email: str


class ZamowienieIn(BaseModel):
    klient_id: int
    kwota: Decimal
    ulica: str
    miasto: str
    kod_pocztowy: str


class ZmianaStatusu(BaseModel):
    status: str
