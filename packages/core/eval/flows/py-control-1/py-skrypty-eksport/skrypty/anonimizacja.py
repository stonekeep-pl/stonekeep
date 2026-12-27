import hashlib
import logging
import sqlite3
import sys

logging.basicConfig(level=logging.INFO)


def anonimizuj_stare(sciezka_bazy: str, przed: str) -> int:
    conn = sqlite3.connect(sciezka_bazy)
    conn.row_factory = sqlite3.Row
    stare = conn.execute(
        "SELECT id, email, pesel, telefon FROM klienci WHERE created_at < ?",
        (przed,),
    ).fetchall()
    for w in stare:
        skrot = hashlib.sha256(w["pesel"].encode()).hexdigest()
        conn.execute("INSERT INTO usunieci (klient_id, skrot) VALUES (?, ?)", (w["id"], skrot))  # EXPECT: government_id -> storage [hash]
        logging.info("Anonimizacja klienta %s (tel. ***%s)", w["id"], w["telefon"][-3:])  # EXPECT: contact -> log [mask]
    conn.commit()
    logging.info("Zanonimizowano %d kont sprzed %s", len(stare), przed)  # EXPECT-NONE
    return len(stare)


if __name__ == "__main__":
    anonimizuj_stare(sys.argv[1], sys.argv[2])
