from pydantic import BaseModel


class NowaReklamacja(BaseModel):
    email: str
    telefon: str | None = None
    numer_zamowienia: str
    sku: str
    opis: str


class NowyKlient(BaseModel):
    imie: str
    nazwisko: str
    email: str
    telefon: str | None = None
    adres: str
