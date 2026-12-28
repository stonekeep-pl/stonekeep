# @stonekeep/react

Consent SDK for React: a `useConsent` hook and an accessible `<ConsentBanner>` that records choices in
the Stonekeep consent ledger.

```jsx
import { ConsentBanner, ConsentProvider, ConsentSettingsButton } from '@stonekeep/react';

<ConsentProvider endpoint="/api/consent" purposes={purposes} language="pl">
  <ConsentBanner privacyPolicyUrl="/prywatnosc" />
  <App />
  <ConsentSettingsButton />{' '}
  {/* opens the choices again; without it the banner leaves a button itself */}
</ConsentProvider>;
```

Nothing is stored in the browser before a choice. What is stored afterwards, how long and why, and what your backend
has to answer, is in [consent.md](https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/consent.md).

Peer dependency: React 18 or 19.

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR/RODO or any other law, and it is not legal advice.

Part of [Stonekeep](https://stonekeep.pl/), open source on [GitHub](https://github.com/stonekeep-pl/stonekeep). Licence: Apache-2.0.
