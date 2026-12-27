/** The cases of the services that came after the first five. One line per service. */
import type { Case } from '../defined-cases.js';
import { idosellCase } from './idosell.js';
import { inpostCase } from './inpost.js';
import { livespaceCase } from './livespace.js';
import { smsapiCase } from './smsapi.js';
import { usercomCase } from './usercom.js';

export const MODULE_CASES: readonly Case[] = [
  idosellCase,
  smsapiCase,
  inpostCase,
  usercomCase,
  livespaceCase,
];
