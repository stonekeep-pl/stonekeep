import { Analytics } from '@segment/analytics-node';
import { PostHog } from 'posthog-node';
import mixpanel from 'mixpanel';
import { createHash } from 'node:crypto';

export const segment = new Analytics({ writeKey: process.env.SEGMENT_KEY ?? '' });
export const posthog = new PostHog(process.env.POSTHOG_KEY ?? '');
export const mp = mixpanel.init(process.env.MIXPANEL_TOKEN ?? '');

export function pseudonym(value: string): string {
  return createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
}

export function trackPurchase(userId: string, props: Record<string, unknown>) {
  segment.track({ userId, event: 'Purchase', properties: props }); // EXPECT-NONE
}
