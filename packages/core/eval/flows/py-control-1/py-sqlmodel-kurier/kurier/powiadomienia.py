import logging
import os

import aiohttp

from .models import Odbiorca, Paczka

logger = logging.getLogger("kurier.powiadomienia")

SMS_URL = os.environ.get("SMS_API_URL", "https://bramka-sms.example/send")
SLEDZENIE_URL = os.environ.get("SLEDZENIE_URL", "https://sledzenie.example/api/statusy")


async def wyslij_sms(odbiorca: Odbiorca, tresc: str) -> int:
    async with aiohttp.ClientSession() as sesja:
        async with sesja.post(SMS_URL, json={"to": odbiorca.telefon, "text": tresc}) as odp:  # EXPECT: contact -> http
            if odp.status >= 400:
                logger.error("Bramka SMS: blad %s dla numeru z koncowka %s", odp.status, odbiorca.telefon[-3:])  # EXPECT: contact -> log [mask]
            return odp.status


async def zglos_status(paczka: Paczka) -> None:
    async with aiohttp.ClientSession() as sesja:
        await sesja.post(SLEDZENIE_URL, json={"numer": paczka.numer, "status": paczka.status})  # EXPECT-NONE
