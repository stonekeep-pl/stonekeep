import hashlib
import logging
import sqlite3

from repozytorium import RepozytoriumKlientow

logging.basicConfig(level=logging.INFO)

conn = sqlite3.connect("kopia_sklepu.db")
conn.row_factory = sqlite3.Row


def synchronizuj(repo: RepozytoriumKlientow):
    liczba = 0
    for kontakt in repo.kontakty():
        conn.execute(  # EXPECT: contact -> storage
            "INSERT OR REPLACE INTO klienci (id, email, telefon) VALUES (?, ?, ?)",
            (kontakt["id"], kontakt["email"], kontakt["telefon"]),
        )
        liczba += 1
    conn.commit()
    logging.info("zsynchronizowano kontaktow: %d", liczba)  # EXPECT-NONE


def znajdz_po_telefonie(koncowka):
    cur = conn.execute("SELECT id, imie, telefon FROM klienci WHERE telefon LIKE ?", ("%" + koncowka,))
    for wiersz in cur.fetchall():
        print(wiersz["id"], wiersz["imie"])  # EXPECT: identity -> log
        print("telefon:", "***" + wiersz["telefon"][-3:])  # EXPECT: contact -> log [mask]


def policz():
    (liczba,) = conn.execute("SELECT count(*) FROM klienci").fetchone()
    print("rekordow w kopii:", liczba)  # EXPECT-NONE
    return liczba


def ostatni():
    wiersz = conn.execute("SELECT imie, nazwisko, pesel FROM klienci ORDER BY id DESC LIMIT 1").fetchone()
    if wiersz is None:
        logging.info("kopia jest pusta")  # EXPECT-NONE
        return
    imie, nazwisko, pesel = wiersz
    logging.info("ostatni klient: %s %s", imie, nazwisko)  # EXPECT: identity -> log
    logging.info("pesel podany: %s", bool(pesel))  # EXPECT-NONE
    if pesel:
        skrot = hashlib.sha256(pesel.encode("utf-8")).hexdigest()
        logging.info("skrot pesel: %s", skrot)  # EXPECT: government_id -> log [hash]


def kolumna_dynamiczna(nazwa):
    cur = conn.execute(f"SELECT {nazwa} FROM klienci LIMIT 3")
    print([wiersz[0] for wiersz in cur.fetchall()])  # EXPECT-GAP


if __name__ == "__main__":
    synchronizuj(RepozytoriumKlientow("dbname=sklep"))
    policz()
    ostatni()
