import structlog
from loguru import logger as loguru_logger

from .baza import klient_po_id, klienci_strumieniem, logowania, polacz, polacz_pymysql

log = structlog.get_logger("raporty")


def zaloguj_klienta(klient, *, z_kontaktem=False):
    if z_kontaktem:
        log.info("klient", id=klient["id"], email=klient["email"], telefon=klient["telefon"])  # EXPECT: contact -> log
    else:
        log.info("klient", id=klient["id"])  # EXPECT-NONE


def zaloguj_logowania(wpisy):
    for wpis in wpisy:
        loguru_logger.info("logowanie z {} ({})", wpis["ip"], wpis["user_agent"])  # EXPECT: online_identifier -> log
    loguru_logger.info("logowan: {}", len(wpisy))  # EXPECT-NONE


def zdarzenie(nazwa, **pola):
    log.info(nazwa, **pola)  # EXPECT: identity -> log; demographic -> log


def raport_gotowy(liczba_wierszy):
    zdarzenie("raport_gotowy", wiersze=liczba_wierszy)


def urodziny(klient):
    zdarzenie("urodziny", imie=klient["imie"], data=klient["data_urodzenia"])


def licznik():
    stan = {"n": 0}

    def nastepny(klient):
        stan["n"] += 1
        loguru_logger.debug("#{} {}", stan["n"], klient["nazwisko"])  # EXPECT: identity -> log
        return stan["n"]

    return nastepny


def przejdz(conn):
    zlicz = licznik()
    ostatni = 0
    for klient in klienci_strumieniem(conn):
        ostatni = zlicz(klient)
    log.info("koniec_przegladu", klientow=ostatni)  # EXPECT-NONE


def zamowienie_przyjete(klient, numer):
    powiazany = log.bind(klient_id=klient["id"])
    powiazany.info("zamowienie_przyjete", numer=numer)  # EXPECT-NONE


def bezpiecznie(funkcja, *args, **kwargs):
    try:
        return funkcja(*args, **kwargs)
    except Exception:
        loguru_logger.exception("blad w {}", funkcja.__name__)  # EXPECT-NONE
        return None


def main(klient_id):
    conn = polacz()
    conn_pymysql = polacz_pymysql()
    klient = klient_po_id(conn, klient_id)
    if klient is not None:
        zaloguj_klienta(klient, z_kontaktem=True)
        urodziny(klient)
        zamowienie_przyjete(klient, "ZA-0001")
    zaloguj_logowania(logowania(conn_pymysql, klient_id))
    raport_gotowy(1)
    bezpiecznie(przejdz, conn)
