import { createHash } from 'node:crypto';
import Mixpanel from 'mixpanel';
import type { Przejazd } from '@prisma/client';

const mp = Mixpanel.init(process.env.MIXPANEL_TOKEN ?? '');

export function sledzPrzejazd(p: Przejazd) {
  mp.track('przejazd_utworzony', { // EXPECT: contact -> analytics [hash]; location -> analytics
    distinct_id: createHash('sha256').update(p.phone).digest('hex'),
    fare: Number(p.fare),
    odbior: p.pickupAddress,
  });
}

export function sledzStatus(p: Przejazd) {
  mp.track('status', { id: p.id, status: p.status, fare: Number(p.fare) }); // EXPECT-NONE
}

export function sledzKlienta(p: Przejazd) {
  mp.people.set(String(p.id), { $name: p.fullName }); // EXPECT: identity -> analytics
}
