/** The modules of described services, in the order of the table. One line per service. */
import type { ServiceModule } from '../module.js';
import { hubspot } from './hubspot.js';
import { idosell } from './idosell.js';
import { inpost } from './inpost.js';
import { intercom } from './intercom.js';
import { klaviyo } from './klaviyo.js';
import { livespace } from './livespace.js';
import { sendgrid } from './sendgrid.js';
import { shopify } from './shopify.js';
import { smsapi } from './smsapi.js';
import { usercom } from './usercom.js';
import { zendesk } from './zendesk.js';

export const MODULES: readonly ServiceModule[] = [
  ...[idosell, smsapi, inpost, usercom, livespace],
  ...[hubspot, klaviyo, zendesk, intercom],
  ...[shopify, sendgrid],
];
