/**
 * Scenarios of automation kept as JSON in the repository: an exported workflow of n8n and a blueprint of
 * Make (Integromat). A step reads the database, a form or the shop, and a later step hands a field over to
 * an address, a mailbox, a sheet, a chat, a CRM or a model. Each such step is a place like a call in the code.
 *
 * What is known of the two formats and from where:
 * - n8n: the keys of a workflow, of a node and of `connections` are those of `IWorkflowBase`, `INode` and
 *   `IConnections` in `packages/workflow/src/interfaces.ts` of n8n-io/n8n, read on 2026-12-27 (packages
 *   `n8n-nodes-base` and `@n8n/n8n-nodes-langchain` 3.8.0), and `{{ $json.… }}` is from docs.n8n.io. The
 *   names of the node types, of their parameters and the other forms of an expression (`$node["…"]`,
 *   `$('…')`, `$env`) are written from memory of exported workflows, not from a specification.
 * - Make: `name`, `flow`, `metadata` and, in a module, `id`, `module`, `version`, `parameters`, `mapper`,
 *   `metadata` are in the API reference at developers.make.com, with `{{1.attachments[]}}` as the only
 *   example of a mapping. Routers (`routes`), the names of the modules and the keys of their mappers are
 *   from memory of exported blueprints.
 *
 * So a step of a kind that is not listed here is never passed over in silence: when it is given a field of
 * a person, a question is asked about it by its name.
 */
import { SQL_HOLE } from '../../flows/paths/sql-read.js';
import type { PathFindingV2 } from '../transfers.js';
import {
  Fields,
  MAIL,
  NOBODY_KNOWS,
  findingsOf,
  hostOfAddress,
  lineOf,
  recipientOfHost,
  recipientOfVariable,
  service,
  unlisted,
  type BesideContext,
  type BesideFile,
  type Origin,
  type Recipient,
  type Rows,
} from './common.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

const isObj = (x: Json | undefined): x is Obj =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: Json | undefined): string | undefined => (typeof x === 'string' ? x : undefined);
/** A resource locator of n8n (`{ __rl, value, mode }`) or the plain text of older versions. */
const located = (x: Json | undefined): string | undefined => (isObj(x) ? str(x.value) : str(x));

/** A file this large is no scenario that a person keeps in a repository. */
const MAX_SIZE = 2_000_000;

/** Is this the name of a file that can be a scenario at all? Only its text can tell. */
export const mayBeScenario = (path: string): boolean =>
  /\.json$/i.test(path) &&
  !/(?:^|\/)(?:package(?:-lock)?|composer|tsconfig[\w.-]*)\.json$/i.test(path);

// ------------------------------------------------------------------------------------------ services

/** Steps that send to a company. The key is the name of the node or of the app, in small letters. */
const SERVICES: Readonly<Record<string, string | undefined>> = {
  gmail: 'gmail',
  'google-email': 'gmail',
  microsoftoutlook: 'outlook',
  'microsoft-email': 'outlook',
  googlesheets: 'google-sheets',
  'google-sheets': 'google-sheets',
  googledrive: 'google-drive',
  'google-drive': 'google-drive',
  googledocs: 'google-docs',
  'google-docs': 'google-docs',
  googlecontacts: 'google-contacts',
  'google-contacts': 'google-contacts',
  googlecalendar: 'google-calendar',
  'google-calendar': 'google-calendar',
  googlechat: 'google-chat',
  microsoftexcel: 'microsoft-excel',
  'microsoft-excel': 'microsoft-excel',
  microsoftteams: 'microsoft-teams',
  'microsoft-teams': 'microsoft-teams',
  microsoftonedrive: 'onedrive',
  onedrive: 'onedrive',
  dropbox: 'dropbox',
  airtable: 'airtable',
  notion: 'notion',
  baserow: 'baserow',
  slack: 'slack',
  telegram: 'telegram',
  discord: 'discord',
  mattermost: 'mattermost',
  rocketchat: 'rocketchat',
  whatsapp: 'whatsapp',
  'whatsapp-business-cloud': 'whatsapp',
  twilio: 'twilio',
  vonage: 'vonage',
  messagebird: 'messagebird',
  pushover: 'pushover',
  hubspot: 'hubspot',
  hubspotcrm: 'hubspot',
  pipedrive: 'pipedrive',
  salesforce: 'salesforce',
  zohocrm: 'zoho-crm',
  zoho: 'zoho-crm',
  freshdesk: 'freshdesk',
  zendesk: 'zendesk',
  intercom: 'intercom',
  activecampaign: 'activecampaign',
  'active-campaign': 'activecampaign',
  mailchimp: 'mailchimp',
  brevo: 'brevo',
  sendinblue: 'brevo',
  mailerlite: 'mailerlite',
  getresponse: 'getresponse',
  sendgrid: 'sendgrid',
  mailgun: 'mailgun',
  mailjet: 'mailjet',
  convertkit: 'convertkit',
  customerio: 'customer.io',
  klaviyo: 'klaviyo',
  mondaycom: 'monday',
  monday: 'monday',
  trello: 'trello',
  asana: 'asana',
  jira: 'jira',
  clickup: 'clickup',
  linear: 'linear',
  github: 'github',
  gitlab: 'gitlab',
  stripe: 'stripe',
  paypal: 'paypal',
  quickbooks: 'quickbooks',
  xero: 'xero',
  typeform: 'typeform',
  calendly: 'calendly',
  segment: 'segment',
  mixpanel: 'mixpanel',
  posthog: 'posthog',
};

/** Steps that run a model. A chat model of n8n is `lmChat…` and is found by its name. */
const MODELS: readonly (readonly [RegExp, string])[] = [
  [/azure.?open.?ai/, 'azure-openai'],
  [/open.?ai|^gpt|chatgpt/, 'openai'],
  [/anthropic|claude/, 'anthropic'],
  [/gemini|vertex|palm|googleai/, 'google-ai'],
  [/mistral/, 'mistral'],
  [/groq/, 'groq'],
  [/cohere/, 'cohere'],
  [/deepseek/, 'deepseek'],
  [/perplexity/, 'perplexity'],
  [/openrouter/, 'openrouter'],
  [/xai|grok/, 'xai'],
  [/hugging.?face/, 'huggingface'],
  [/ollama/, 'ollama'],
  [/bedrock/, 'aws-bedrock'],
];
const modelOf = (name: string): Recipient | undefined => {
  const found = MODELS.find(([pattern]) => pattern.test(name))?.[1];
  return found === undefined ? undefined : service(found, 'ai_service');
};

/** Addresses of a letter: whom it is for, and no content. */
const MAIL_ADDRESSES =
  /^(?:to|cc|bcc|from|replyto|sendto|toemail|ccemail|bccemail|fromemail|sender)$/i;

// ------------------------------------------------------------------------------------------ n8n

/** Nodes of n8n that only pass, pick or order what they were given. */
const N8N_PASS = new Set(
  (
    'if switch filter merge noop wait splitinbatches limit sort removeduplicates itemlists splitout ' +
    'comparedatasets stopanderror respondtowebhook executiondata'
  ).split(' '),
);
/** Nodes that make something new of it inside of n8n: what comes out has other keys. */
const N8N_INSIDE = new Set(
  (
    'set code function functionitem aggregate summarize datetime crypto html markdown xml renamekeys ' +
    'executeworkflow executeworkflowtrigger stickynote manualtrigger scheduletrigger cron interval start ' +
    'errortrigger readbinaryfile readbinaryfiles writebinaryfile readwritefile converttofile ' +
    'extractfromfile spreadsheetfile movebinarydata compression editimage n8n n8ntrigger localfiletrigger ' +
    'debughelper executecommand'
  ).split(' '),
);
/** Databases of the company itself: a read is where the data come from, a write stays at home. */
const N8N_DATABASES = new Set(
  'postgres mysql mariadb microsoftsql mongodb cratedb questdb timescaledb redis sqlite'.split(' '),
);
/** A form or a call from outside: its keys are what a visitor typed. */
const N8N_REQUESTS = new Set('webhook formtrigger form chattrigger'.split(' '));
/** The shop of the company itself: an order comes from it, and writing to it is no other company. */
const OWN_SHOPS = new Set('woocommerce shopify wordpress prestashop magento2 magento'.split(' '));
/** Nodes of LangChain that hand their text to the model that is attached to them. */
const N8N_CHAINS =
  /^(?:agent|chain\w*|informationextractor|textclassifier|sentimentanalysis|openaiassistant)$/;

interface Node {
  name: string;
  /** `httprequest` of `n8n-nodes-base.httpRequest`. */
  kind: string;
  type: string;
  parameters: Obj;
  disabled: boolean;
  line: number;
}

interface Ref {
  /** The step that is named; undefined is the one before this step. */
  from?: string | undefined;
  /** Without a key: the whole item. */
  path: string[];
}

const KEY = String.raw`(?:\s*\??\.\s*[A-Za-z_$][\w$]*(?![\w$])(?!\s*\()|\s*\[\s*(?:"[^"\]]+"|'[^'\]]+'|\d+)\s*\])`;
const NODE_REF = new RegExp(
  String.raw`(?:\$node\s*(?:\[\s*(?:"([^"]+)"|'([^']+)')\s*\]|\.([A-Za-z_]\w*))|\$\(\s*(?:"([^"]+)"|'([^']+)')\s*\)|\$items\(\s*(?:"([^"]+)"|'([^']+)')[^)]*\))` +
    String.raw`((?:\s*\.\s*(?:item|first\(\)|last\(\)|all\(\)|itemMatching\([^)]*\)|pairedItem\([^)]*\))|\s*\[\s*\d+\s*\])*)` +
    String.raw`(?:\s*\.\s*(?:json|data))?(${KEY}*)`,
  'g',
);
const INPUT_REF = new RegExp(
  String.raw`(?:\$json|\$input\s*\.\s*(?:item|first\(\)|last\(\))\s*\.\s*json|\$data|\$input\s*\.\s*all\(\))(${KEY}*)`,
  'g',
);

/** `.body["e-mail"].value` as a list of keys, without numbers of items. */
const keysOf = (path: string): string[] =>
  [...path.matchAll(/\.\s*([A-Za-z_$][\w$]*)|\[\s*(?:"([^"\]]+)"|'([^'\]]+)')\s*\]/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? '',
  );

/** The code of an expression: everything of `={{ … }} text {{ … }}` that is between the brackets. */
function n8nCode(value: string): string | undefined {
  if (!value.startsWith('=')) return undefined;
  const blocks = [...value.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1] ?? '');
  return blocks.length > 0 ? blocks.join('\n') : value.slice(1);
}

function n8nRefs(value: string): Ref[] {
  const code = n8nCode(value);
  if (code === undefined) return [];
  const out: Ref[] = [];
  const rest = code.replace(NODE_REF, (...m: (string | undefined)[]) => {
    const from = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? m[7];
    out.push({ from, path: keysOf(m[9] ?? '') });
    return ' ';
  });
  for (const m of rest.matchAll(INPUT_REF)) out.push({ path: keysOf(m[1] ?? '') });
  return out;
}

/** Every text of the parameters, with the key it stands under. */
function texts(value: Json | undefined, key = '', out: { key: string; text: string }[] = []) {
  if (typeof value === 'string') out.push({ key, text: value });
  else if (Array.isArray(value)) for (const v of value) texts(v, key, out);
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) texts(v, k, out);
  return out;
}

/** The name of a field that a step gives to its value: `{ name: 'tel', value: '={{ … }}' }`. */
function assigned(parameters: Obj): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (x: Json | undefined): void => {
    if (Array.isArray(x)) x.forEach(visit);
    else if (isObj(x)) {
      const [name, value] = [str(x.name), x.value];
      if (name !== undefined && typeof value === 'string') out.set(name, value);
      Object.values(x).forEach(visit);
    }
  };
  visit(parameters);
  return out;
}

class N8n {
  private readonly nodes = new Map<string, Node>();
  /** Who gives its items to a node, and which models are attached to it. */
  private readonly before = new Map<string, string[]>();
  private readonly models = new Map<string, string[]>();
  private readonly fields: Fields;

  constructor(
    private readonly file: BesideFile,
    workflow: Obj,
    private readonly ctx: BesideContext,
  ) {
    this.fields = new Fields(ctx);
    for (const n of Array.isArray(workflow.nodes) ? workflow.nodes : []) {
      if (!isObj(n)) continue;
      const [name, type] = [str(n.name), str(n.type)];
      if (name === undefined || type === undefined) continue;
      const at = new RegExp(
        `"name"\\s*:\\s*${JSON.stringify(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      ).exec(file.text);
      this.nodes.set(name, {
        name,
        type,
        kind: (type.split('.').pop() ?? type).toLowerCase().replace(/tool$/, ''),
        parameters: isObj(n.parameters) ? n.parameters : {},
        disabled: n.disabled === true,
        line: at ? lineOf(file.text, at.index) : 1,
      });
    }
    for (const [from, outputs] of Object.entries(
      isObj(workflow.connections) ? workflow.connections : {},
    ))
      for (const [type, lists] of Object.entries(isObj(outputs) ? outputs : {}))
        for (const list of Array.isArray(lists) ? lists : [])
          for (const link of Array.isArray(list) ? list : []) {
            const to = isObj(link) ? str(link.node) : undefined;
            if (to === undefined) continue;
            const into =
              type === 'main' ? this.before : type === 'ai_languageModel' ? this.models : undefined;
            into?.set(to, [...(into.get(to) ?? []), from]);
          }
  }

  /** What the database gives at this node. Undefined: it writes, or what it reads is not known. */
  private rows(n: Node): Rows | undefined {
    const p = n.parameters;
    const operation = str(p.operation) ?? (str(p.query) === undefined ? '' : 'executeQuery');
    const query = str(p.query);
    if (/^(?:executeQuery|executeSql)$/i.test(operation) && query !== undefined)
      return this.fields.query(query.replace(/^=/, '').replace(/\{\{[\s\S]*?\}\}/g, SQL_HOLE));
    if (/^(?:select|find|get|getAll|aggregate)$/i.test(operation)) {
      const table = located(p.table) ?? located(p.collection) ?? located(p.tableId);
      return table === undefined ? undefined : this.fields.rowsOf(table);
    }
    return undefined;
  }

  private isRead(n: Node): boolean {
    const operation = str(n.parameters.operation) ?? '';
    return (
      N8N_DATABASES.has(n.kind) &&
      (/^(?:executeQuery|executeSql|select|find|get|getAll|aggregate)$/i.test(operation) ||
        (operation === '' && str(n.parameters.query) !== undefined))
    );
  }

  /** The fields that a key of the items of `name` can be. `seen` stops a loop of the scenario. */
  private from(
    name: string,
    path: readonly string[],
    direct: boolean,
    seen: Set<string>,
  ): Origin[] {
    const n = this.nodes.get(name);
    if (n === undefined || seen.has(name)) return [];
    seen.add(name);
    const key = path[path.length - 1];
    const weaker = (list: Origin[]): Origin[] =>
      direct ? list : list.map((o) => ({ ...o, direct: false }));
    if (this.isRead(n)) {
      const rows = this.rows(n);
      if (rows === undefined) return key === undefined ? [] : weaker(this.fields.named('', key));
      return weaker(key === undefined ? rows.all() : (rows.field(path[0] ?? key) ?? []));
    }
    if (N8N_REQUESTS.has(n.kind.replace(/trigger$/, '')) || N8N_REQUESTS.has(n.kind))
      return key === undefined ? [] : this.fields.named('request', key);
    // a node that was switched off hands on what it got
    if (N8N_PASS.has(n.kind) || n.disabled) return this.input(name, path, direct, seen);
    if (n.kind === 'set' && key !== undefined) {
      const value = assigned(n.parameters).get(path[0] ?? key);
      if (value !== undefined)
        return n8nRefs(value).flatMap((r) => this.resolve(name, r, direct, new Set(seen)));
      // the other keys are kept or not, by an option that changed its name between versions
      return this.input(name, path, false, seen);
    }
    if (key === undefined) return [];
    // code, an answer of a service, an order of the shop: only the name of the key is known
    const before = N8N_INSIDE.has(n.kind) ? this.input(name, path, false, seen) : [];
    return before.length > 0 ? before : this.fields.named('', key);
  }

  private input(
    name: string,
    path: readonly string[],
    direct: boolean,
    seen: Set<string>,
  ): Origin[] {
    return (this.before.get(name) ?? []).flatMap((b) => this.from(b, path, direct, seen));
  }

  private resolve(at: string, ref: Ref, direct: boolean, seen: Set<string>): Origin[] {
    if (ref.from !== undefined) return this.from(ref.from, ref.path, direct, seen);
    const found = this.input(at, ref.path, direct, seen);
    const key = ref.path[ref.path.length - 1];
    // a step that nothing leads to still names the field
    return found.length > 0 || key === undefined || (this.before.get(at)?.length ?? 0) > 0
      ? found
      : this.fields.named('', key);
  }

  /** `https://api.firma.example/x`, `={{ $env.CRM_URL }}/x`, or an address that only the run knows. */
  private addressOf(url: string | undefined): Recipient {
    if (url === undefined) return NOBODY_KNOWS;
    const text = url.replace(/^=/, '').trim();
    const variable =
      /^\{\{\s*\$(?:env|vars)\s*(?:\.\s*([A-Za-z_]\w*)|\[\s*["']([^"']+)["']\s*\])\s*\}\}/.exec(
        text,
      );
    if (variable) return recipientOfVariable(variable[1] ?? variable[2] ?? '', this.ctx);
    const host = hostOfAddress(text.replace(/\{\{[\s\S]*?\}\}/g, '\ufffc'));
    return host === undefined ? NOBODY_KNOWS : recipientOfHost(host, this.ctx);
  }

  private recipientOf(n: Node): Recipient | undefined {
    if (n.kind === 'httprequest' || n.kind === 'graphql')
      return this.addressOf(str(n.parameters.url) ?? str(n.parameters.endpoint));
    if (n.kind === 'emailsend' || n.kind === 'sendemail') return MAIL;
    if (n.type.includes('langchain')) {
      if (N8N_CHAINS.test(n.kind)) {
        const attached = (this.models.get(n.name) ?? [])
          .map((m) => modelOf(this.nodes.get(m)?.kind ?? ''))
          .find((r) => r !== undefined);
        return attached ?? unlisted('model AI');
      }
      // a model, a memory or a tool that is attached to a chain gets nothing by itself
      const isPart = [...this.models.values()].some((list) => list.includes(n.name));
      return isPart ? undefined : (modelOf(n.kind) ?? undefined);
    }
    const known = SERVICES[n.kind.replace(/trigger$/, '')];
    if (known !== undefined) return service(known);
    return modelOf(n.kind) ?? unlisted(`węzeł n8n ${n.type.split('.').pop() ?? n.type}`);
  }

  findings(): PathFindingV2[] {
    const out: PathFindingV2[] = [];
    for (const n of this.nodes.values()) {
      const base = n.kind.replace(/trigger$/, '');
      if (n.disabled || N8N_PASS.has(n.kind) || N8N_INSIDE.has(n.kind)) continue;
      if (N8N_DATABASES.has(n.kind) || N8N_REQUESTS.has(n.kind) || N8N_REQUESTS.has(base)) continue;
      if (OWN_SHOPS.has(base) || n.kind.endsWith('trigger')) continue;
      const recipient = this.recipientOf(n);
      if (recipient === undefined) continue;
      const isMail = recipient === MAIL || /^(?:gmail|outlook)$/.test(recipient.name);
      const origins: Origin[] = [];
      for (const { key, text } of texts(n.parameters)) {
        if (isMail && MAIL_ADDRESSES.test(key)) continue;
        // every item as it came: `autoMapInputData` of a sheet or a table
        if (/^autoMapInputData$/i.test(text))
          origins.push(...this.resolve(n.name, { path: [] }, true, new Set()));
        for (const ref of n8nRefs(text))
          origins.push(...this.resolve(n.name, ref, true, new Set()));
      }
      out.push(
        ...findingsOf(origins, recipient, { file: this.file.path, line: n.line, step: n.name }),
      );
    }
    return out;
  }
}

// ------------------------------------------------------------------------------------------ Make

/** Apps of Make that only shape what they were given, or keep it inside of Make. */
const MAKE_INSIDE = new Set(
  (
    'builtin util json regexp math csv xml text-parser tools flow-control datastore data-store ' +
    'placeholder scenario-service archive image markdown'
  ).split(' '),
);
const MAKE_DATABASES = new Set(
  'mysql postgres postgresql mssql microsoft-sql-server mariadb mongodb'.split(' '),
);

interface Module {
  id: number;
  app: string;
  action: string;
  mapper: Json;
  line: number;
}

const MAKE_REF =
  /(\d+)\.((?:`[^`]+`|[A-Za-z_][\w$-]*)(?:\[\d*\])?(?:\.(?:`[^`]+`|[A-Za-z_][\w$-]*)(?:\[\d*\])?)*)/g;

class Make {
  private readonly modules: Module[] = [];
  private readonly fields: Fields;

  constructor(
    private readonly file: BesideFile,
    blueprint: Obj,
    private readonly ctx: BesideContext,
  ) {
    this.fields = new Fields(ctx);
    const places = [...file.text.matchAll(/"module"\s*:\s*"/g)].map((m) =>
      lineOf(file.text, m.index),
    );
    const visit = (flow: Json | undefined): void => {
      for (const m of Array.isArray(flow) ? flow : []) {
        if (!isObj(m)) continue;
        const module = str(m.module);
        if (module !== undefined) {
          const [app = '', action = ''] = module.split(':');
          this.modules.push({
            id: typeof m.id === 'number' ? m.id : -1,
            app: app.toLowerCase(),
            action,
            mapper: m.mapper ?? null,
            line: places[this.modules.length] ?? 1,
          });
        }
        for (const route of Array.isArray(m.routes) ? m.routes : [])
          if (isObj(route)) visit(route.flow);
        if (Array.isArray(m.onerror)) visit(m.onerror);
      }
    };
    visit(blueprint.flow);
  }

  private rows(m: Module): Rows | undefined {
    if (!isObj(m.mapper)) return undefined;
    const query = str(m.mapper.query) ?? str(m.mapper.sql);
    if (query !== undefined) return this.fields.query(query.replace(/\{\{[\s\S]*?\}\}/g, SQL_HOLE));
    const table = str(m.mapper.table);
    return table === undefined || !/^(?:select|search|list|get|watch)/i.test(m.action)
      ? undefined
      : this.fields.rowsOf(table);
  }

  private origin(id: number, path: string): Origin[] {
    const keys = path.split('.').map((k) => k.replace(/\[\d*\]$/, '').replace(/^`|`$/g, ''));
    const key = keys[keys.length - 1] ?? '';
    const m = this.modules.find((x) => x.id === id);
    if (m === undefined) return this.fields.named('', key);
    if (MAKE_DATABASES.has(m.app)) {
      const rows = this.rows(m);
      return rows === undefined ? this.fields.named('', key) : (rows.field(keys[0] ?? key) ?? []);
    }
    return this.fields.named(m.app === 'gateway' ? 'request' : '', key);
  }

  private recipientOf(m: Module): Recipient | undefined {
    if (MAKE_INSIDE.has(m.app) || MAKE_DATABASES.has(m.app) || OWN_SHOPS.has(m.app))
      return undefined;
    if (m.app === 'gateway') return undefined;
    if (m.app === 'http') {
      const url = isObj(m.mapper) ? str(m.mapper.url) : undefined;
      const host =
        url === undefined ? undefined : hostOfAddress(url.replace(/\{\{[\s\S]*?\}\}/g, '\ufffc'));
      return host === undefined ? NOBODY_KNOWS : recipientOfHost(host, this.ctx);
    }
    if (m.app === 'email' || m.app === 'smtp') return MAIL;
    const known = SERVICES[m.app];
    if (known !== undefined) return service(known);
    return modelOf(m.app) ?? unlisted(`moduł Make ${m.app}`);
  }

  findings(): PathFindingV2[] {
    const out: PathFindingV2[] = [];
    for (const m of this.modules) {
      const recipient = this.recipientOf(m);
      if (recipient === undefined) continue;
      const isMail = recipient === MAIL || /^(?:gmail|outlook)$/.test(recipient.name);
      const origins: Origin[] = [];
      for (const { key, text } of texts(m.mapper)) {
        if (isMail && MAIL_ADDRESSES.test(key)) continue;
        for (const block of text.matchAll(/\{\{([\s\S]*?)\}\}/g))
          for (const ref of (block[1] ?? '').matchAll(MAKE_REF))
            origins.push(...this.origin(Number(ref[1]), ref[2] ?? ''));
      }
      out.push(
        ...findingsOf(origins, recipient, {
          file: this.file.path,
          line: m.line,
          step: `${m.id}. ${m.app}:${m.action}`,
        }),
      );
    }
    return out;
  }
}

// ------------------------------------------------------------------------------------------ files

const isN8n = (x: Json): x is Obj =>
  isObj(x) &&
  isObj(x.connections) &&
  Array.isArray(x.nodes) &&
  x.nodes.length > 0 &&
  x.nodes.every((n) => isObj(n) && typeof n.type === 'string' && typeof n.name === 'string');

const isMake = (x: Json): x is Obj =>
  isObj(x) &&
  Array.isArray(x.flow) &&
  x.flow.length > 0 &&
  x.flow.every((m) => isObj(m) && typeof m.module === 'string' && /^[\w-]+:[\w-]+$/.test(m.module));

/** What kind of scenario a file is, and the ways that it holds. Undefined: it is none. */
export function scenarioFindings(
  file: BesideFile,
  ctx: BesideContext,
): { kind: 'n8n' | 'make'; findings: PathFindingV2[] } | undefined {
  if (!mayBeScenario(file.path) || file.text.length > MAX_SIZE) return undefined;
  // a cheap look before the whole text is parsed
  if (!/"(?:nodes|flow)"\s*:/.test(file.text)) return undefined;
  let parsed: Json;
  try {
    parsed = JSON.parse(file.text) as Json;
  } catch {
    return undefined;
  }
  // n8n exports several workflows as a list
  const all = Array.isArray(parsed) ? parsed : [parsed];
  if (all.length > 0 && all.every(isN8n))
    return { kind: 'n8n', findings: all.flatMap((w) => new N8n(file, w, ctx).findings()) };
  if (isMake(parsed)) return { kind: 'make', findings: new Make(file, parsed, ctx).findings() };
  return undefined;
}
