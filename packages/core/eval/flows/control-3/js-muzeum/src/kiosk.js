import { PostHog } from 'posthog-node';

const ph = new PostHog(process.env.POSTHOG_KEY ?? 'phc_test');

export function zdarzenieKiosku(g, akcja) {
  ph.capture({ distinctId: `kiosk-${akcja}`, event: 'kiosk', properties: { grupa: g.id, osob: g.liczebnosc } }); // EXPECT-NONE
}

export function zdarzenieOpiekuna(g) {
  ph.identify({ distinctId: String(g.id), properties: { email: g.email, nazwisko: g.lastName } }); // EXPECT: contact -> analytics; identity -> analytics
}
