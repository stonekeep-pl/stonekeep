import json
from datetime import datetime, timezone

PLIK = "dane/rozmowy.jsonl"


def zapisz_rozmowe(email: str, numer: str | None, odpowiedz: str) -> None:
    wpis = {
        "email": email,
        "numer": numer,
        "odpowiedz": odpowiedz,
        "kiedy": datetime.now(timezone.utc).isoformat(),
    }
    with open(PLIK, "a", encoding="utf-8") as f:
        f.write(json.dumps(wpis) + "\n")  # EXPECT: contact -> export


def policz_rozmowy() -> int:
    with open(PLIK, encoding="utf-8") as f:
        liczba = sum(1 for _ in f)
    with open("dane/licznik.txt", "w", encoding="utf-8") as f:
        f.write(str(liczba))  # EXPECT-NONE
    return liczba
