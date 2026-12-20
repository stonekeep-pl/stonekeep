import OpenAI from 'openai';

const openai = new OpenAI();

export async function wstepnaOcena(wizyta, tekst) {
  const kontekst = [`Pacjent: ${wizyta.firstName}`, `Rozpoznanie: ${wizyta.diagnosis ?? 'brak'}`, `Pytanie: ${tekst}`].join('\n');
  const odp = await openai.chat.completions.create({ // EXPECT: identity -> ai; health -> ai
    model: 'gpt-4o',
    messages: [{ role: 'user', content: kontekst }],
  });
  return odp.choices[0].message.content;
}

export async function ocenaBezDanych(tekst, grupa) {
  return openai.chat.completions.create({ model: 'gpt-4o', messages: [{ role: 'user', content: `Pytanie: ${tekst}, grupa: ${grupa}` }] }); // EXPECT-NONE
}

export async function ocenaZImieniem(wizyta, tekst) {
  const { diagnosis, pesel, ...reszta } = wizyta;
  return openai.chat.completions.create({ model: 'gpt-4o', messages: [{ role: 'user', content: `${reszta.firstName}: ${tekst}` }] }); // EXPECT: identity -> ai
}
