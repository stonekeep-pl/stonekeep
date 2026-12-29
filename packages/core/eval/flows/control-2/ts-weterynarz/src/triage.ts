import OpenAI from 'openai';
import { Owner, Pet, Visit } from './models';

const openai = new OpenAI();

async function loadVisit(visitId: number) {
  const visit = await Visit.findByPk(visitId);
  if (!visit) throw new Error('no visit');
  const pet = await Pet.findByPk(visit.petId);
  if (!pet) throw new Error('no pet');
  const owner = await Owner.findByPk(pet.ownerId);
  if (!owner) throw new Error('no owner');
  return { visit, pet, owner };
}

export async function triageNote(visitId: number) {
  const { visit, pet, owner } = await loadVisit(visitId);
  const prompt = `Species ${pet.species}, weight ${pet.weightKg} kg. Owner: ${owner.lastName}, ${owner.city}. Note: ${visit.note}`;
  const out = await openai.chat.completions.create({ // EXPECT: identity -> ai; location -> ai
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: prompt }],
  });
  return out.choices[0]?.message?.content ?? '';
}

export async function triageBlind(visitId: number) {
  const { visit, pet, owner } = await loadVisit(visitId);
  const returning = Boolean(owner.email);
  const prompt = `Species ${pet.species}, weight ${pet.weightKg} kg, returning client: ${returning}. Note: ${visit.note}`;
  const out = await openai.chat.completions.create({ // EXPECT-NONE
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: prompt }],
  });
  return out.choices[0]?.message?.content ?? '';
}
