import { Analytics } from '@segment/analytics-node';
const analytics = new Analytics({ writeKey: 'x' });
export function capture(event: string, properties: Record<string, unknown>) {
  analytics.track({ anonymousId: '1', event, properties }); // EXPECT: contact -> analytics
}
