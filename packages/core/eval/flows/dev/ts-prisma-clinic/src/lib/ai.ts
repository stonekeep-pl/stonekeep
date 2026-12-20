import OpenAI, { AzureOpenAI } from 'openai';
import { GoogleGenerativeAI } from '@google/generative-ai';
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const azure = new AzureOpenAI({});
export async function ask(prompt: string) {
  const r = await client.responses.create({ model: 'gpt-4o-mini', input: prompt }); // EXPECT: health -> ai; identity -> ai
  return r.output_text;
}
export async function askAzure(question: string) {
  return azure.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: question }] }); // EXPECT: location -> ai
}
const gemini = new GoogleGenerativeAI('k').getGenerativeModel({ model: 'gemini-pro' });
export const summarise = (text: string) => gemini.generateContent(['Streść', text]); // EXPECT: contact -> ai
