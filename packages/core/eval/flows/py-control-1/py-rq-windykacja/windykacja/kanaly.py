import logging
import os
import smtplib
import urllib.parse
import urllib.request

logger = logging.getLogger("windykacja.kanaly")

SMS_URL = os.environ.get("SMS_URL", "https://sms.operator.example/api/send")
SMTP_HOST = os.environ.get("SMTP_HOST", "smtp.biuro.example")
NADAWCA = "windykacja@biuro.example"


def kanal_dla(kwota) -> str:
    if kwota < 50:
        return "brak"
    return "sms" if kwota < 500 else "email"


def wyslij_sms(telefon: str, tresc: str) -> None:
    dane = urllib.parse.urlencode({"to": telefon, "msg": tresc}).encode()
    with urllib.request.urlopen(urllib.request.Request(SMS_URL, data=dane, method="POST"), timeout=10) as odp:  # EXPECT: contact -> http
        logger.debug("Bramka SMS odpowiedziala %s", odp.status)  # EXPECT-NONE


def wyslij_email(email: str, imie: str, numer: str, kwota) -> None:
    tresc = f"Dzien dobry {imie},\nprosimy o wplate {kwota} PLN (naleznosc nr {numer})."
    wiadomosc = f"From: {NADAWCA}\r\nTo: {email}\r\nSubject: Wezwanie do zaplaty {numer}\r\n\r\n{tresc}"
    with smtplib.SMTP(SMTP_HOST) as smtp:
        smtp.sendmail(NADAWCA, [email], wiadomosc.encode("utf-8"))  # EXPECT: contact -> http; identity -> http


def uruchom_kanal(nazwa_kanalu: str, *args):
    return globals()["wyslij_" + nazwa_kanalu](*args)  # EXPECT-GAP
