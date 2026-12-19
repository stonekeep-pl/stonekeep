const Mixpanel = require('mixpanel');
const prisma = require('./prisma');

const mixpanel = Mixpanel.init(process.env.MIXPANEL_TOKEN || 'dev');

async function reportShipped(subscriberId) {
  const s = await prisma.subscriber.findUnique({ where: { id: subscriberId } });
  mixpanel.track('box_shipped', { distinct_id: s.id, plan: s.plan }); // EXPECT-NONE
  mixpanel.people.set(String(s.id), { $email: s.email, $first_name: s.firstName }); // EXPECT: contact -> analytics; identity -> analytics
}

async function churnSnapshot() {
  const subs = await prisma.subscriber.findMany();
  const clean = { ...subs[0], email: undefined, phone: undefined, firstName: undefined, lastName: undefined, address1: undefined, postcode: undefined, city: undefined };
  console.log(clean); // EXPECT-NONE
  const paused = subs.filter((s) => s.status === 'paused').map((s) => s.id);
  console.log('paused: ' + paused.length); // EXPECT-NONE
  console.log(subs[0][Object.keys(subs[0])[0]]); // EXPECT-GAP
}

module.exports = { reportShipped, churnSnapshot };
