import os

import httpx

PLATNOSCI_URL = os.environ.get("PLATNOSCI_URL", "https://api.platnosci.example/v1")


def maskuj_iban(iban: str) -> str:
    return iban[:4] + "*" * 18 + iban[-4:]


def zlec_zwrot(numer: str, iban: str, odbiorca: str) -> None:
    with httpx.Client(base_url=PLATNOSCI_URL, timeout=10) as http:
        odp = http.post("/zwroty", json={"numer": numer, "iban": iban, "odbiorca": odbiorca})  # EXPECT: financial -> http; identity -> http
        odp.raise_for_status()
        http.post("/zdarzenia", json={"typ": "zwrot", "numer": numer})  # EXPECT-NONE
