from openai import AsyncOpenAI, OpenAI

from .models import Klient, Reklamacja

client = AsyncOpenAI()

SYSTEM = "Jestes asystentem dzialu reklamacji sklepu internetowego. Odpowiadasz jednym slowem."


async def sklasyfikuj(opis: str, sku: str) -> str:
    odp = await client.chat.completions.create(  # EXPECT-NONE
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": f"Produkt {sku}: {opis}"},
        ],
    )
    return odp.choices[0].message.content.strip()


async def zaproponuj_odpowiedz(klient: Klient, rekl: Reklamacja) -> str:
    prompt = (
        f"Napisz uprzejma odpowiedz dla klienta {klient.imie} {klient.nazwisko}. "
        f"Reklamacja dotyczy produktu {rekl.sku}, status: {rekl.status}."
    )
    odp = await client.chat.completions.create(  # EXPECT: identity -> ai
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": prompt}],
    )
    return odp.choices[0].message.content


def indeksuj(reklamacje: list[Reklamacja]) -> list[list[float]]:
    sync = OpenAI()
    wynik = sync.embeddings.create(  # EXPECT-NONE
        model="text-embedding-3-small",
        input=[f"{r.sku} {r.status}" for r in reklamacje],
    )
    return [d.embedding for d in wynik.data]
