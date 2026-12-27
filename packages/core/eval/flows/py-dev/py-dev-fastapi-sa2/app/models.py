from datetime import date
from decimal import Decimal
from typing import Optional

from sqlalchemy import ForeignKey, Numeric, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class Klient(Base):
    __tablename__ = "klienci"

    id: Mapped[int] = mapped_column(primary_key=True)
    imie: Mapped[str] = mapped_column(String(80))
    nazwisko: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255), unique=True)
    telefon: Mapped[Optional[str]] = mapped_column(String(20))
    pesel: Mapped[Optional[str]] = mapped_column(String(11))
    data_urodzenia: Mapped[Optional[date]]
    aktywny: Mapped[bool] = mapped_column(default=True)

    zamowienia: Mapped[list["Zamowienie"]] = relationship(back_populates="klient")


class Zamowienie(Base):
    __tablename__ = "zamowienia"

    id: Mapped[int] = mapped_column(primary_key=True)
    klient_id: Mapped[int] = mapped_column(ForeignKey("klienci.id"))
    nr_zamowienia: Mapped[str] = mapped_column(String(20), unique=True)
    status: Mapped[str] = mapped_column(String(20), default="nowe")
    kwota: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    ulica: Mapped[str] = mapped_column(String(160))
    miasto: Mapped[str] = mapped_column(String(80))
    kod_pocztowy: Mapped[str] = mapped_column(String(6))

    klient: Mapped["Klient"] = relationship(back_populates="zamowienia")
