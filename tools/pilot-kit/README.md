# The pilot kit: for us

`pnpm kit --key <private key> --out <folder>` makes one ZIP from the commit that is checked out; `pnpm test:kit` proves
it. What the customer reads is `instrukcja.md`.

## Giving it to an agency

1. Make it from a clean commit. The program prints the SHA-256 of the ZIP and the fingerprint of the key.
2. Send the ZIP.
3. Give the sum and the fingerprint **another way**: by telephone, at a meeting or on paper. Never in the mail with the ZIP:
   whoever could change the ZIP could change them too, and then the check proves nothing.
4. Write down which agency got which version (`0.10.0-pilot.g<commit>`).

## The switch

The kit changes no database and makes no copy of data. `zrob.mjs` writes `PILOT = true` into the packed
`@stonekeep/core/dist/version.js`; in the repository it is `false`. It goes away only when the new engine is on the main line
and has passed the attack on it.

## What we may say

- "Maszyna potrzebuje kilku sekund; ile potrzebuje człowiek, sprawdzimy razem z Państwem." Nobody has timed a person yet.
- Tried on Windows 11 (x64) and Linux (x64) with Node.js 20, 22 and 24. macOS not yet. Add a system to `instrukcja.md` only after `pnpm test:kit` has passed on it.

## MySQL and MariaDB

WooCommerce and PrestaShop keep their data there. `zrob.mjs` puts `mysql2` and what it needs into the kit as soon as
`packages/core/package.json` names it among `peerDependencies`; the lockfile says which version. Until then the kit is
made without it, and `INSTRUKCJA.md` says that these databases are not served yet. `sprawdz.mjs` reads from
`zestaw.json` which of the two it has to prove.
