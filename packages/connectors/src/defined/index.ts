/** The services that are described by data. The eight hand-written plugins are not among them. */
import type { Assumption } from '../assumptions.js';
import type { SaasPlugin } from '../types.js';
import type { ServiceModule } from './module.js';
import { MODULES } from './services/index.js';
import { definedPlugin } from './connector.js';
import { serviceDefinitionSchema, type ServiceDefinition } from './schema.js';
import { brevo } from './services/brevo.js';
import { freshdesk } from './services/freshdesk.js';
import { mailerlite } from './services/mailerlite.js';
import { pipedrive } from './services/pipedrive.js';
import { woocommerce } from './services/woocommerce.js';

export {
  OWN_PL,
  NOT_PROVEN_PL,
  capabilitiesOf,
  definedPlugin,
  fieldAt,
  phoneDigits,
} from './connector.js';
export type { DefinedOptions } from './connector.js';
export type { AssumptionRow, ServiceModule, ServiceSigns } from './module.js';
export {
  parseServiceDefinition,
  serviceDefinitionSchema,
  type ServiceDefinition,
  type ServiceDefinitionInput,
} from './schema.js';

/** The services added after the first five: one module each, see `module.ts`. */
export const SERVICE_MODULES: readonly ServiceModule[] = MODULES;

/** Checked when the program starts: a built-in description that does not pass is a bug of ours. */
export const BUILTIN_DEFINITIONS: readonly ServiceDefinition[] = [
  brevo,
  mailerlite,
  freshdesk,
  pipedrive,
  woocommerce,
  ...MODULES.map((m) => m.definition),
].map((d) => serviceDefinitionSchema.parse(d));

/** One plugin per built-in description. Erasing is refused in each of them. */
export const definedPlugins = (): SaasPlugin[] =>
  BUILTIN_DEFINITIONS.map((d) => definedPlugin(d, { origin: 'builtin', erase: 'refused' }));

/** The lists of the modules, in the form of `../assumptions.ts`. */
export const MODULE_ASSUMPTIONS: Readonly<Record<string, readonly Assumption[]>> =
  Object.fromEntries(
    MODULES.map((m) => [
      m.definition.id,
      m.assumptions.map(([id, verdict, source, text, note]) => ({
        ...{ id, text, verdict, source, readOn: m.readOn },
        seenIn: m.raw.includes(id) ? ('raw' as const) : ('summary' as const),
        ...(note !== undefined ? { note } : {}),
      })),
    ]),
  );
