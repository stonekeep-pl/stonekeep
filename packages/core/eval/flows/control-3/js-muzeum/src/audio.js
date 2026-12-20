import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';

export async function powitanie(g) {
  const { text } = await generateText({ // EXPECT: identity -> ai
    model: openai('gpt-4o-mini'),
    prompt: `Napisz powitanie dla grupy prowadzonej przez ${g.firstName} ${g.lastName}, liczebność ${g.liczebnosc}`,
  });
  return text;
}

export async function powitanieOgolne(jezyk) {
  const { text } = await generateText({ model: openai('gpt-4o-mini'), prompt: `Powitanie po: ${jezyk}` }); // EXPECT-NONE
  return text;
}
