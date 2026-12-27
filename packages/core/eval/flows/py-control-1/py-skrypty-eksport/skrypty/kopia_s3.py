import os

import boto3

from baza import polacz

BUCKET = os.environ.get("KOPIE_BUCKET", "sklep-kopie-example")

ZAPYTANIE = """
    SELECT z.numer_zamowienia, z.total, k.email, k.ulica, k.kod_pocztowy
    FROM zamowienia z
    JOIN klienci k ON k.id = z.klient_id
    WHERE z.status = 'wyslane'
"""


def kopia_zamowien(s3=None) -> int:
    s3 = s3 or boto3.client("s3")
    conn = polacz()
    cur = conn.cursor()
    cur.execute(ZAPYTANIE)
    wiersze = cur.fetchall()

    linie = []
    for numer, total, email, ulica, kod in wiersze:
        linie.append(f"{numer};{total};{email};{ulica} {kod}")
    s3.put_object(Bucket=BUCKET, Key="kopie/zamowienia.csv", Body="\n".join(linie).encode("utf-8"))  # EXPECT: contact -> http; location -> http

    sumy = [f"{w[0]};{w[1]}" for w in wiersze]
    s3.put_object(Bucket=BUCKET, Key="kopie/sumy.csv", Body="\n".join(sumy).encode("utf-8"))  # EXPECT-NONE

    print(f"Kopia: {len(linie)} wierszy")  # EXPECT-NONE
    return len(linie)


if __name__ == "__main__":
    kopia_zamowien()
