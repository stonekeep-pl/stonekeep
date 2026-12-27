from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class Klient(Base):
    __tablename__ = "klienci"

    id: Mapped[int] = mapped_column(primary_key=True)
    imie: Mapped[str] = mapped_column(String(80))
    nazwisko: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255), unique=True)
    telefon: Mapped[str | None] = mapped_column(String(20))
    adres: Mapped[str] = mapped_column(String(255))

    reklamacje: Mapped[list["Reklamacja"]] = relationship(back_populates="klient")


class Reklamacja(Base):
    __tablename__ = "reklamacje"

    id: Mapped[int] = mapped_column(primary_key=True)
    klient_id: Mapped[int] = mapped_column(ForeignKey("klienci.id"))
    numer_zamowienia: Mapped[str] = mapped_column(String(20))
    sku: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="nowa")
    opis: Mapped[str] = mapped_column(Text)

    klient: Mapped[Klient] = relationship(back_populates="reklamacje")
