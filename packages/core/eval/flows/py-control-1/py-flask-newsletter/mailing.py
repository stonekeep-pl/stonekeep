import logging
import os

import requests

logger = logging.getLogger("newsletter.mailing")

DOSTAWCA_URL = os.environ.get("MAILING_API_URL", "https://api.mailing.example/v2")


def wyslij_powitanie(email: str, imie: str) -> bool:
    ladunek = {"szablon": "powitanie", "do": email, "zmienne": {"imie": imie}}
    odp = requests.post(f"{DOSTAWCA_URL}/wyslij", json=ladunek, timeout=5)  # EXPECT: contact -> http; identity -> http
    if not odp.ok:
        logger.error("Dostawca odrzucil powitanie: %s", odp.status_code)  # EXPECT-NONE
    return odp.ok


def zglos_do_dostawcy(sub_id: int, status: str) -> None:
    requests.put(f"{DOSTAWCA_URL}/kontakty/{sub_id}", json={"status": status}, timeout=5)  # EXPECT-NONE
