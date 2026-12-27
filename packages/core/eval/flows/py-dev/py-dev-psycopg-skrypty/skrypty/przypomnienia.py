import argparse
import logging
import smtplib
from email.message import EmailMessage

from repozytorium import RepozytoriumKlientow

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("przypomnienia")


def zbuduj_wiadomosc(numer, kwota, imie, email):
    msg = EmailMessage()
    msg["Subject"] = f"Przypomnienie o platnosci {numer}"
    msg["From"] = "sklep@przyklad.example"
    msg["To"] = email
    msg.set_content(
        f"Dzien dobry {imie},\n"
        f"zamowienie {numer} na kwote {kwota} zl czeka na platnosc.\n"
        f"Wiadomosc wyslano na adres {email}."
    )
    return msg


def main():
    parser = argparse.ArgumentParser(description="Przypomnienia o nieoplaconych zamowieniach")
    parser.add_argument("--dni", type=int, default=3)
    parser.add_argument("--dsn", default="dbname=sklep")
    parser.add_argument("--na-sucho", action="store_true")
    args = parser.parse_args()

    repo = RepozytoriumKlientow(args.dsn)
    zalegle = repo.nieoplacone(args.dni)
    print(f"Zaleglych zamowien: {len(zalegle)}")  # EXPECT-NONE
    with smtplib.SMTP("smtp.poczta.example", 587) as smtp:
        smtp.starttls()
        for numer, kwota, imie, email in zalegle:
            if args.na_sucho:
                print("na sucho:", numer, email)  # EXPECT: contact -> log
                continue
            smtp.send_message(zbuduj_wiadomosc(numer, kwota, imie, email))  # EXPECT: identity -> http; contact -> http
            logger.info("wyslano przypomnienie dla zamowienia %s", numer)  # EXPECT-NONE
            logger.info(f"odbiorca: {imie} <{email}>")  # EXPECT: identity -> log; contact -> log
            repo.oznacz_przypomniane(numer)

    kontakty = repo.kontakty()
    bez_telefonu = [k for k in kontakty if not k["telefon"]]
    logger.info("klientow bez telefonu: %d", len(bez_telefonu))  # EXPECT-NONE
    for kontakt in bez_telefonu[:5]:
        logger.info("brak telefonu: %s", kontakt["email"])  # EXPECT: contact -> log
    print("wszystkich klientow:", repo.liczba_klientow())  # EXPECT-NONE
    repo.zamknij()


if __name__ == "__main__":
    main()
