import os

import httpx

from .models import Klient, Reklamacja

SERWIS_URL = os.environ.get("SERWIS_URL", "https://serwis.example/api/zgloszenia")


async def powiadom_serwis(klient: Klient, rekl: Reklamacja) -> None:
    kontakt = {"email": klient.email, "telefon": klient.telefon}
    zgloszenie = {
        "numer": rekl.numer_zamowienia,
        "sku": rekl.sku,
        "kontakt": kontakt,
        "odbior": klient.adres,
    }
    async with httpx.AsyncClient(timeout=10) as http:
        await http.post(SERWIS_URL, json=zgloszenie)  # EXPECT: contact -> http; location -> http
        await http.post(SERWIS_URL + "/licznik", json={"sku": rekl.sku, "status": rekl.status})  # EXPECT-NONE
