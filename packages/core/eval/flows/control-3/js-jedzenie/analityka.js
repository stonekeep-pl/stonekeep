const crypto = require('crypto');
const Analytics = require('analytics-node');

const analytics = new Analytics(process.env.SEGMENT_KEY || 'test');

function zdarzenieZamowienia(klient, zamowienie) {
  analytics.track({ // EXPECT: contact -> analytics [hash]; location -> analytics
    userId: crypto.createHash('sha256').update(klient.email).digest('hex'),
    event: 'Zamowienie',
    properties: { suma: zamowienie.suma, dzielnica: klient.address },
  });
}

function zdarzenieOtwarcia(klient) {
  analytics.identify({ userId: String(klient.id), traits: { plan: 'free' } }); // EXPECT-NONE
}

function profil(klient) {
  analytics.identify({ userId: String(klient.id), traits: { name: `${klient.firstName} ${klient.lastName}`, email: klient.email } }); // EXPECT: identity -> analytics; contact -> analytics
}

module.exports = { zdarzenieZamowienia, zdarzenieOtwarcia, profil };
