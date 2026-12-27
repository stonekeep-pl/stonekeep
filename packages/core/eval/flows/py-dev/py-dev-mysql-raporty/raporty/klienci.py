import logging

from .baza import klient_po_id, klienci_strumieniem

logger = logging.getLogger("raporty.klienci")


class Raport:
    naglowek = "RAPORT"

    def __init__(self, conn):
        self.conn = conn
        self.wiersze = []

    @property
    def liczba(self):
        return len(self.wiersze)

    @staticmethod
    def format_kwoty(kwota):
        return f"{kwota:.2f} zl"

    @classmethod
    def uruchom(cls, conn, sciezka):
        raport = cls(conn)
        raport.zbierz()
        raport.zapisz(sciezka)
        logger.info("%s: zapisano %d wierszy", cls.__name__, raport.liczba)  # EXPECT-NONE
        return raport

    def zbierz(self):
        raise NotImplementedError

    def zapisz(self, sciezka):
        raise NotImplementedError


class RaportKlientow(Raport):
    naglowek = "KLIENCI"

    def zbierz(self):
        self.wiersze = list(klienci_strumieniem(self.conn))

    @property
    def emaile(self):
        return [w["email"] for w in self.wiersze]

    def zapisz(self, sciezka):
        with open(sciezka, "w", encoding="utf-8") as plik:
            plik.write(self.naglowek + "\n")  # EXPECT-NONE
            for w in self.wiersze:
                plik.write(f"{w['id']};{w['nazwisko']};{w['miasto']}\n")  # EXPECT: identity -> export; location -> export
        print("adresy do wysylki:", ", ".join(self.emaile))  # EXPECT: contact -> log


class RaportSprzedazy(Raport):
    naglowek = "SPRZEDAZ"

    def zbierz(self):
        cur = self.conn.cursor()
        cur.execute("SELECT status, COUNT(*), SUM(kwota) FROM zamowienia GROUP BY status")
        self.wiersze = cur.fetchall()
        cur.close()

    def zapisz(self, sciezka):
        with open(sciezka, "w", encoding="utf-8") as plik:
            for status, liczba, suma in self.wiersze:
                plik.write(f"{status};{liczba};{self.format_kwoty(suma)}\n")  # EXPECT-NONE


class RaportUrodzin(Raport):
    naglowek = "URODZINY"

    def zbierz(self):
        cur = self.conn.cursor(dictionary=True)
        cur.execute("SELECT imie, data_urodzenia FROM klienci WHERE MONTH(data_urodzenia) = MONTH(CURDATE())")
        self.wiersze = cur.fetchall()
        cur.close()

    def zapisz(self, sciezka):
        posortowane = sorted(self.wiersze, key=lambda w: w["data_urodzenia"])
        with open(sciezka, "w", encoding="utf-8") as plik:
            for w in posortowane:
                plik.write(f"{w['imie']};{w['data_urodzenia']}\n")  # EXPECT: identity -> export; demographic -> export


def drukuj_kontakty(conn, tylko_miasto=None, *, pokaz_telefon=False):
    for w in klienci_strumieniem(conn):
        if tylko_miasto and w["miasto"] != tylko_miasto:
            continue
        if pokaz_telefon:
            print(w["nazwisko"], w["telefon"])  # EXPECT: identity -> log; contact -> log
        else:
            print(w["nazwisko"])  # EXPECT: identity -> log


def profil_demograficzny(conn, klient_id):
    klient = klient_po_id(conn, klient_id)
    if klient is None:
        print("brak klienta", klient_id)  # EXPECT-NONE
        return
    print("plec:", klient["plec"], "ur.", klient["data_urodzenia"])  # EXPECT: demographic -> log


def aktywne_adresy(conn):
    wiersze = list(klienci_strumieniem(conn))
    z_telefonem = list(filter(lambda w: w["telefon"], wiersze))
    print("klientow z telefonem:", len(z_telefonem))  # EXPECT-NONE
    adresy = list(map(lambda w: w["email"].lower(), wiersze))
    return sorted(adresy)
