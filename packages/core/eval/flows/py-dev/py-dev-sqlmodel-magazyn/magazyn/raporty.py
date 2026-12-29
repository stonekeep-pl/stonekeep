import json
import logging
from dataclasses import asdict, dataclass

from sqlmodel import Session, select

from .models import Klient, Produkt, Zamowienie

logger = logging.getLogger("magazyn.raporty")


@dataclass
class PozycjaRaportu:
    numer: str
    nazwa_produktu: str
    ilosc: int
    email_klienta: str


@dataclass(frozen=True)
class Podsumowanie:
    liczba: int
    sztuk: int


def zbierz(session: Session) -> list[PozycjaRaportu]:
    pozycje = []
    for zamowienie in session.exec(select(Zamowienie)).all():
        klient = session.get(Klient, zamowienie.klient_id)
        produkt = session.get(Produkt, zamowienie.produkt_id)
        pozycje.append(
            PozycjaRaportu(
                numer=zamowienie.numer,
                nazwa_produktu=produkt.nazwa,
                ilosc=zamowienie.ilosc,
                email_klienta=klient.email,
            )
        )
    return pozycje


def drukuj(pozycje: list[PozycjaRaportu]) -> None:
    for p in pozycje:
        print(f"{p.numer}: {p.nazwa_produktu} x{p.ilosc}")  # EXPECT-NONE
        logger.debug("pozycja %s dla %s", p.numer, p.email_klienta)  # EXPECT: contact -> log


def podsumuj(pozycje: list[PozycjaRaportu]) -> Podsumowanie:
    wynik = Podsumowanie(liczba=len(pozycje), sztuk=sum(p.ilosc for p in pozycje))
    logger.info("podsumowanie: %s", asdict(wynik))  # EXPECT-NONE
    return wynik


def zapisz(pozycje: list[PozycjaRaportu], sciezka: str) -> None:
    with open(sciezka, "w", encoding="utf-8") as plik:
        json.dump([asdict(p) for p in pozycje], plik)  # EXPECT: contact -> export


def opisz_status(zamowienie: Zamowienie, klient: Klient) -> str:
    match zamowienie.status:
        case "nowe":
            logger.info("zamowienie %s czeka na kompletacje", zamowienie.numer)  # EXPECT-NONE
            return "do kompletacji"
        case "wyslane":
            logger.info("paczka %s jedzie do %s", zamowienie.numer, klient.miasto)  # EXPECT: location -> log
            return "w drodze"
        case _:
            logger.warning("nieznany status %s", zamowienie.status)  # EXPECT-NONE
            return "nieznany"


def najlepsi(session: Session, ile: int = 3) -> None:
    liczniki: dict[int, int] = {}
    for zamowienie in session.exec(select(Zamowienie)).all():
        liczniki[zamowienie.klient_id] = liczniki.get(zamowienie.klient_id, 0) + zamowienie.ilosc
    ranking = sorted(liczniki.items(), key=lambda para: para[1], reverse=True)[:ile]
    for klient_id, sztuk in ranking:
        klient = session.get(Klient, klient_id)
        print(f"{klient.nazwisko}: {sztuk} szt.")  # EXPECT: identity -> log
    print("liczba kupujacych:", len(liczniki))  # EXPECT-NONE
