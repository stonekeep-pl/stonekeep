/**
 * What `init` can propose: a described service whose package, host or variable name is seen in the
 * project. A pure function over names. No value of a variable is read and nothing is written.
 */
import { BUILTIN_DEFINITIONS, SERVICE_MODULES } from './index.js';
import type { ServiceSigns } from './module.js';
import type { ServiceDefinition } from './schema.js';

/** The signs of the first five services; the later ones carry theirs in their module. */
const FIRST_SIGNS: Readonly<Record<string, ServiceSigns>> = {
  brevo: {
    npm: ['@getbrevo/brevo', 'sib-api-v3-sdk'],
    composer: ['getbrevo/brevo-php'],
    hosts: ['api.brevo.com'],
    env: ['BREVO_API_KEY'],
  },
  mailerlite: {
    npm: ['@mailerlite/mailerlite-nodejs'],
    composer: ['mailerlite/mailerlite-php'],
    hosts: ['connect.mailerlite.com'],
    env: ['MAILERLITE_API_KEY'],
  },
  freshdesk: { hosts: ['freshdesk.com'], env: ['FRESHDESK_API_KEY'] },
  pipedrive: { npm: ['pipedrive'], hosts: ['pipedrive.com'], env: ['PIPEDRIVE_API_TOKEN'] },
  woocommerce: {
    npm: ['@woocommerce/woocommerce-rest-api'],
    composer: ['automattic/woocommerce'],
    hosts: ['/wp-json/wc/'],
    env: ['WC_CONSUMER_KEY', 'WOOCOMMERCE_CONSUMER_KEY'],
  },
};

export const SERVICE_SIGNS: Readonly<Record<string, ServiceSigns>> = {
  ...FIRST_SIGNS,
  ...Object.fromEntries(SERVICE_MODULES.map((m) => [m.definition.id, m.signs])),
};

/** What a project shows. Names only. */
export interface ProjectSigns {
  npm?: readonly string[];
  composer?: readonly string[];
  /** Host names or pieces of addresses seen in code or configuration. */
  hosts?: readonly string[];
  /** Names of environment variables, e.g. the keys of `.env.example`. Never their values. */
  envNames?: readonly string[];
}

export interface ServiceProposal {
  id: string;
  labelPl: string;
  /** What gave it away, in Polish, e.g. `npm: smsapi` or `zmienna: BREVO_API_KEY`. */
  seen: string;
  /** The same as data, for a caller that words it in another language. */
  sign: { kind: 'npm' | 'composer' | 'host' | 'env'; name: string };
  /** Lines for `stonekeep.connector.yaml`, under `saas:`. */
  snippet: string;
  /** The same lines with English comments. */
  snippetEn: string;
  /** The provider's page the description was written from. */
  docs: string;
}

const SIGN_PL = { npm: 'npm', composer: 'composer', host: 'adres', env: 'zmienna' } as const;
const SAFE_NAME = /^[\w@./-]{1,80}$/;

/** The entry of a described service as a person would write it. Names of variables, never values. */
const FORM_EN = {
  label: 'one part of a host name',
  host: 'a host name, without https://',
  id: 'an id',
} as const;

export function connectorSnippet(d: ServiceDefinition, lang: 'pl' | 'en' = 'pl'): string {
  const env = d.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const secret = (d.auth.kind === 'basic' && d.auth.second) || d.auth.kind === 'token';
  const identity =
    d.record.find.by === 'phone'
      ? '{ phone: { column: phone }, name: { column: full_name } }'
      : '{ email: { column: email }, name: { column: full_name } }';
  return [
    `  - type: ${d.id}`,
    ...Object.entries(d.settings).map(
      ([name, s]) => `    ${name}: # ${lang === 'pl' ? s.labelPl : (s.labelEn ?? FORM_EN[s.form])}`,
    ),
    `    apiKey: env:${env}_API_KEY`,
    ...(secret ? [`    apiSecret: env:${env}_API_SECRET`] : []),
    `    identity: ${identity}`,
  ].join('\n');
}

export function proposeServices(project: ProjectSigns): ServiceProposal[] {
  const low = (list: readonly string[] | undefined): string[] =>
    (list ?? []).filter((x) => SAFE_NAME.test(x)).map((x) => x.toLowerCase());
  const npm = new Set(low(project.npm));
  const composer = new Set(low(project.composer));
  // An address is only compared, never printed: the proposal names the sign of the list.
  const hosts = (project.hosts ?? []).filter((x) => x.length <= 300).map((x) => x.toLowerCase());
  const names = new Set((project.envNames ?? []).filter((x) => SAFE_NAME.test(x)));
  const out: ServiceProposal[] = [];
  for (const d of BUILTIN_DEFINITIONS) {
    const signs = SERVICE_SIGNS[d.id];
    if (signs === undefined) continue;
    const byNpm = signs.npm?.find((p) => npm.has(p));
    const byComposer = signs.composer?.find((p) => composer.has(p));
    const byHost = signs.hosts?.find((h) => hosts.some((seen) => seen.includes(h)));
    const byEnv = signs.env?.find((n) => names.has(n));
    const sign: ServiceProposal['sign'] | undefined =
      byNpm !== undefined
        ? { kind: 'npm', name: byNpm }
        : byComposer !== undefined
          ? { kind: 'composer', name: byComposer }
          : byHost !== undefined
            ? { kind: 'host', name: byHost }
            : byEnv !== undefined
              ? { kind: 'env', name: byEnv }
              : undefined;
    if (sign === undefined) continue;
    out.push({
      id: d.id,
      labelPl: d.labelPl,
      seen: `${SIGN_PL[sign.kind]}: ${sign.name}`,
      sign,
      snippet: connectorSnippet(d),
      snippetEn: connectorSnippet(d, 'en'),
      docs: d.docs[0]?.url ?? '',
    });
  }
  return out;
}
