import hashlib
import json

from .models import Czlonek


def eksport_segmentu(session, status: str, sciezka: str) -> int:
    czlonkowie = session.query(Czlonek).filter(Czlonek.status == status).all()
    wiersze = [
        {
            "id": c.id,
            "email_sha": hashlib.sha256(c.email.lower().encode()).hexdigest(),
            "total": float(c.total),
        }
        for c in czlonkowie
    ]
    with open(sciezka, "w", encoding="utf-8") as f:
        json.dump(wiersze, f)  # EXPECT: contact -> export [hash]
    print(f"Segment {status}: {len(wiersze)} rekordow")  # EXPECT-NONE
    return len(wiersze)


def urodziny_w_miesiacu(session, miesiac: int) -> None:
    for c in session.query(Czlonek).all():
        if c.birth_date and c.birth_date.month == miesiac:
            print(c.id, c.birth_date.isoformat(), c.phone)  # EXPECT: demographic -> log; contact -> log


def suma_zakupow(session) -> None:
    razem = sum(float(c.total) for c in session.query(Czlonek).all())
    with open("raporty/suma.txt", "w", encoding="utf-8") as f:
        f.write(f"Suma zakupow czlonkow klubu: {razem:.2f} PLN\n")  # EXPECT-NONE
