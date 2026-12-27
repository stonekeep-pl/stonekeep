import json

import anthropic
from openai import OpenAI

klient = OpenAI()
claude = anthropic.Anthropic()

SYSTEM = "Jestes asystentem sklepu internetowego. Odpowiadasz krotko i po polsku."


def zapytaj_model(pytanie: str, **kontekst) -> str:
    wiadomosci = [{"role": "system", "content": SYSTEM}]
    if kontekst:
        wiadomosci.append({"role": "system", "content": "Kontekst: " + json.dumps(kontekst)})
    wiadomosci.append({"role": "user", "content": pytanie})
    odp = klient.chat.completions.create(model="gpt-4o-mini", messages=wiadomosci)  # EXPECT: identity -> ai
    return odp.choices[0].message.content


def streszcz_opinie(tresc: str, ocena) -> str:
    odp = claude.messages.create(  # EXPECT-NONE
        model="claude-haiku-4-5",
        max_tokens=200,
        messages=[{"role": "user", "content": f"Ocena {ocena}/5. Strescic opinie: {tresc}"}],
    )
    return odp.content[0].text
