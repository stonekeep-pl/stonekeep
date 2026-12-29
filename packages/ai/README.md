# @stonekeep/ai

Setup assistant for Stonekeep: drafts the connector config from schema metadata. A privacy guardrail
checks every prompt before it is sent, so data values never leave your machine; only schema names do.
Needs `@anthropic-ai/sdk@1` (install it yourself) and an Anthropic API key when it calls the model; everything else in Stonekeep works without it.

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR/RODO or any other law, and it is not legal advice.

Part of [Stonekeep](https://stonekeep.pl/), open source on [GitHub](https://github.com/stonekeep-pl/stonekeep). Licence: Apache-2.0.
