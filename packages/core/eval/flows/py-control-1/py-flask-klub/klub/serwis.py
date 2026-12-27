import logging
import os
import secrets
import smtplib
from datetime import date
from email.message import EmailMessage

import segment.analytics as analytics

from .models import Czlonek, Kupon

logger = logging.getLogger("klub")

SMTP_HOST = os.environ.get("SMTP_HOST", "smtp.poczta.example")
NADAWCA = "klub@sklep.example"


class SerwisLojalnosci:
    def __init__(self, session, czlonek: Czlonek):
        self.session = session
        self.czlonek = czlonek

    def wydaj_kupon(self) -> Kupon:
        kupon = Kupon(czlonek_id=self.czlonek.id, kod_rabatowy=secrets.token_hex(4).upper(), status="aktywny")
        self.session.add(kupon)  # EXPECT-NONE
        self.session.commit()
        self._wyslij_mail("Twoj kupon", f"Kod rabatowy: {kupon.kod_rabatowy}")
        logger.info("Kupon %s wydany, czlonek %s", kupon.kod_rabatowy, self.czlonek.id)  # EXPECT-NONE
        return kupon

    def _wyslij_mail(self, temat: str, tresc: str) -> None:
        msg = EmailMessage()
        msg["From"] = NADAWCA
        msg["To"] = self.czlonek.email
        msg["Subject"] = temat
        msg.set_content(f"Dzien dobry {self.czlonek.first_name},\n\n{tresc}")
        with smtplib.SMTP(SMTP_HOST, 587) as smtp:
            smtp.send_message(msg)  # EXPECT: contact -> http; identity -> http

    def zyczenia_urodzinowe(self) -> bool:
        urodziny = self.czlonek.birth_date
        dzis = date.today()
        if urodziny is None or (urodziny.month, urodziny.day) != (dzis.month, dzis.day):
            return False
        self._wyslij_mail("Wszystkiego najlepszego!", "Mamy dla Ciebie prezent w sklepie.")
        logger.info("Zyczenia wyslane, czlonek %s", self.czlonek.id)  # EXPECT-NONE
        return True

    def identyfikuj(self) -> None:
        cechy = {
            "email": self.czlonek.email,
            "postal_code": self.czlonek.postal_code,
            "status": self.czlonek.status,
        }
        analytics.identify(self.czlonek.id, cechy)  # EXPECT: contact -> analytics; location -> analytics
