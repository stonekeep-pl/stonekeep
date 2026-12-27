/** The services that are described by data. The eight hand-written plugins are not among them. */
import type { SaasPlugin } from '../types.js';
import { definedPlugin } from './connector.js';
import { serviceDefinitionSchema, type ServiceDefinition } from './schema.js';
import { brevo } from './services/brevo.js';
import { freshdesk } from './services/freshdesk.js';
import { mailerlite } from './services/mailerlite.js';
import { pipedrive } from './services/pipedrive.js';
import { woocommerce } from './services/woocommerce.js';

export { OWN_PL, NOT_PROVEN_PL, capabilitiesOf, definedPlugin, fieldAt } from './connector.js';
export type { DefinedOptions } from './connector.js';
export {
  parseServiceDefinition,
  serviceDefinitionSchema,
  type ServiceDefinition,
  type ServiceDefinitionInput,
} from './schema.js';

/** Checked when the program starts: a built-in description that does not pass is a bug of ours. */
export const BUILTIN_DEFINITIONS: readonly ServiceDefinition[] = [
  brevo,
  mailerlite,
  freshdesk,
  pipedrive,
  woocommerce,
].map((d) => serviceDefinitionSchema.parse(d));

/** One plugin per built-in description. Erasing is refused in each of them. */
export const definedPlugins = (): SaasPlugin[] =>
  BUILTIN_DEFINITIONS.map((d) => definedPlugin(d, { origin: 'builtin', erase: 'refused' }));
