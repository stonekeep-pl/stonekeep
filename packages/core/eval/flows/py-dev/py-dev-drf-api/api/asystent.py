import json
import logging

from openai import OpenAI

logger = logging.getLogger(__name__)
client = OpenAI()

MODEL = "gpt-4o-mini"


def zaproponuj_odpowiedz(reklamacja):
    klient = reklamacja.klient
    prompt = (
        f"Napisz uprzejma odpowiedz na reklamacje kategorii {reklamacja.kategoria}. "
        f"Klient ma na imie {klient.imie}."
    )
    odp = client.chat.completions.create(  # EXPECT: identity -> ai
        model=MODEL,
        messages=[
            {"role": "system", "content": "Jestes konsultantem sklepu internetowego."},
            {"role": "user", "content": prompt},
        ],
    )
    logger.info("zuzyto tokenow: %s", odp.usage.total_tokens)  # EXPECT-NONE
    return odp.choices[0].message.content


def nadaj_priorytet(reklamacja):
    pytanie = f"Kategoria: {reklamacja.kategoria}, status: {reklamacja.status}. Podaj priorytet od 1 do 3."
    odp = client.chat.completions.create(  # EXPECT-NONE
        model=MODEL,
        messages=[{"role": "user", "content": pytanie}],
    )
    priorytet = odp.choices[0].message.content.strip()
    logger.info("reklamacja %s dostala priorytet %s", reklamacja.pk, priorytet)  # EXPECT-NONE
    return priorytet


def podsumuj_klienta(klient):
    ostatnia = klient.przesylki.order_by("-id").first()
    kontekst = {
        "email": klient.email,
        "miasto": ostatnia.miasto if ostatnia else None,
        "przesylek": klient.przesylki.count(),
    }
    odp = client.responses.create(model=MODEL, input=json.dumps(kontekst))  # EXPECT: contact -> ai; location -> ai
    return odp.output_text


def wektor_adresu(przesylka):
    tekst = f"{przesylka.ulica}, {przesylka.kod_pocztowy} {przesylka.miasto}"
    odp = client.embeddings.create(model="text-embedding-3-small", input=tekst)  # EXPECT: location -> ai
    logger.debug("wektor dla przesylki %s gotowy", przesylka.pk)  # EXPECT-NONE
    return odp.data[0].embedding


def wektor_kategorii(reklamacja):
    odp = client.embeddings.create(model="text-embedding-3-small", input=reklamacja.kategoria)  # EXPECT-NONE
    return odp.data[0].embedding
