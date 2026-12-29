/** The cases of the services that came after the first five. One line per service. */
import type { Case } from '../defined-cases.js';
import { hubspotCase } from './hubspot.js';
import { idosellCase } from './idosell.js';
import { inpostCase } from './inpost.js';
import { intercomCase } from './intercom.js';
import { klaviyoCase } from './klaviyo.js';
import { livespaceCase } from './livespace.js';
import { sendgridCase } from './sendgrid.js';
import { shopifyCase } from './shopify.js';
import { smsapiCase } from './smsapi.js';
import { usercomCase } from './usercom.js';
import { zendeskCase } from './zendesk.js';

export const MODULE_CASES: readonly Case[] = [
  idosellCase,
  smsapiCase,
  inpostCase,
  usercomCase,
  livespaceCase,
  hubspotCase,
  klaviyoCase,
  zendeskCase,
  intercomCase,
  shopifyCase,
  sendgridCase,
];
