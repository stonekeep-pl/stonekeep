import csv
import json
import logging
import sys

from baza import pobierz_klientow, polacz

logging.basicConfig(level=logging.INFO)


def zapisz_csv(klienci: list[dict], sciezka: str) -> None:
    with open(sciezka, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["id", "email", "telefon"])
        w.writeheader()  # EXPECT-NONE
        for k in klienci:
            w.writerow({"id": k["id"], "email": k["email"], "telefon": k["telefon"]})  # EXPECT: contact -> export


def zapisz_statystyki(klienci: list[dict], sciezka: str) -> None:
    podsumowanie = {
        "liczba": len(klienci),
        "z_telefonem": sum(1 for k in klienci if k["telefon"]),
    }
    with open(sciezka, "w", encoding="utf-8") as f:
        json.dump(podsumowanie, f)  # EXPECT-NONE


def zglos(co: str, wartosc: str, klient_id: int) -> None:
    logging.warning("%s: %s (klient %s)", co, wartosc, klient_id)  # EXPECT: contact -> log


def sprawdz_dane(klienci: list[dict]) -> None:
    for k in klienci:
        if "@" not in k["email"]:
            zglos("niepoprawny e-mail", k["email"], k["id"])
        if not k["telefon"]:
            zglos("brak telefonu", "-", k["id"])


def filtruj(klienci: list[dict], wyrazenie: str) -> list[dict]:
    return [k for k in klienci if eval(wyrazenie, {}, {"k": k})]  # EXPECT-GAP


def main() -> None:
    conn = polacz()
    klienci = pobierz_klientow(conn)
    if len(sys.argv) > 1:
        klienci = filtruj(klienci, sys.argv[1])
    sprawdz_dane(klienci)
    zapisz_csv(klienci, "eksport/klienci.csv")
    zapisz_statystyki(klienci, "eksport/statystyki.json")

    urodzeni = [(k["imie"], k["data_urodzenia"]) for k in klienci if k["data_urodzenia"]]
    with open("eksport/urodziny.txt", "w", encoding="utf-8") as f:
        for imie, data in urodzeni:
            f.write(f"{imie};{data}\n")  # EXPECT: identity -> export; demographic -> export

    print(f"Wyeksportowano {len(klienci)} klientow")  # EXPECT-NONE
    cur = conn.cursor()
    cur.execute("INSERT INTO eksporty (liczba, status) VALUES (%s, %s)", (len(klienci), "ok"))  # EXPECT-NONE
    conn.commit()


if __name__ == "__main__":
    main()
