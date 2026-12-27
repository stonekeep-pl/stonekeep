import logging

import psycopg2
from psycopg2.extras import RealDictCursor

logger = logging.getLogger(__name__)


class RepozytoriumKlientow:
    """Dostep do tabel klientow i zamowien przez jedno polaczenie."""

    def __init__(self, dsn):
        self.conn = psycopg2.connect(dsn)

    def pobierz(self, klient_id):
        with self.conn.cursor() as cur:
            cur.execute("SELECT imie, nazwisko, email, telefon FROM klienci WHERE id = %s", (klient_id,))
            wiersz = cur.fetchone()
        if wiersz is None:
            logger.warning("klient %s nie istnieje", klient_id)  # EXPECT-NONE
            return None
        logger.debug("pobrano klienta %s (%s)", klient_id, wiersz[2])  # EXPECT: contact -> log
        return wiersz

    def kontakty(self):
        with self.conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SELECT id, email, telefon FROM klienci ORDER BY id")
            return cur.fetchall()

    def nieoplacone(self, dni):
        with self.conn.cursor() as cur:
            cur.execute(
                "SELECT z.numer, z.kwota, k.imie, k.email "
                "FROM zamowienia z JOIN klienci k ON k.id = z.klient_id "
                "WHERE z.status = 'nieoplacone' AND z.utworzono < now() - make_interval(days => %s)",
                (dni,),
            )
            return cur.fetchall()

    def liczba_klientow(self):
        with self.conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM klienci")
            (liczba,) = cur.fetchone()
        logger.info("w bazie jest %d klientow", liczba)  # EXPECT-NONE
        return liczba

    def oznacz_przypomniane(self, numer):
        with self.conn.cursor() as cur:
            cur.execute("UPDATE zamowienia SET status = 'przypomniane' WHERE numer = %s", (numer,))  # EXPECT-NONE
        self.conn.commit()

    def archiwizuj(self, klient_id):
        wiersz = self.pobierz(klient_id)
        if wiersz is None:
            return False
        with self.conn.cursor() as cur:
            cur.execute("INSERT INTO archiwum_klientow (klient_id, email) VALUES (%s, %s)", (klient_id, wiersz[2]))  # EXPECT: contact -> storage
        self.conn.commit()
        logger.info("zarchiwizowano klienta %s", klient_id)  # EXPECT-NONE
        return True

    def zamknij(self):
        self.conn.close()
