/**
 * What the engine knows about packages and global functions: which calls are sinks (logs, AI,
 * analytics, HTTP, storage, exports), which give records of personal data, which transform a value.
 *
 * Knowledge is matched on the way a value was reached from an import (`Lib`): package name and the
 * path of properties, calls (`()`) and constructions (`new`). A name alone counts only for globals of
 * the language (`console`, `fetch`, PHP functions) and for logger objects by convention.
 */
import { own } from './own.js';
import { serviceOfHost } from './services.js';
import type { Lib } from './values.js';

export type PathSinkKind = 'log' | 'ai' | 'analytics' | 'http' | 'storage' | 'export';

export const LOG_LEVELS = new Set([
  'log',
  'info',
  'warn',
  'warning',
  'error',
  'debug',
  'trace',
  'fatal',
  'notice',
  'critical',
  'alert',
  'emergency',
  'verbose',
  'silly',
  'success',
  'fail',
]);

/** Logger packages: the call of a level method on any object reached from them is a log. */
export const LOGGER_PKGS: Readonly<Record<string, string>> = {
  pino: 'pino',
  'pino-http': 'pino',
  winston: 'winston',
  bunyan: 'bunyan',
  log4js: 'log4js',
  loglevel: 'loglevel',
  consola: 'consola',
  signale: 'signale',
  tslog: 'tslog',
  npmlog: 'npmlog',
  roarr: 'roarr',
  '@nestjs/common': 'nestjs',
  '@sentry/node': 'sentry',
};

/** A name that by convention is a logger object: `logger`, `log`, `this.logger`, `auditLogger`. */
export const LOGGER_NAME =
  /^(?:logger|log|logs|logging|_?log(?:ger)?|[a-z][A-Za-z0-9]*Logger|[a-z][a-z0-9_]*_logger)$/;

const tail = (path: readonly string[], want: readonly string[]): boolean =>
  path.length >= want.length && want.every((w, i) => path[path.length - want.length + i] === w);

export interface AiCall {
  provider: string;
}

const OPENAI_TAILS = [
  ['chat', 'completions', 'create'],
  ['chat', 'completions', 'stream'],
  ['chat', 'completions', 'parse'],
  ['responses', 'create'],
  ['responses', 'stream'],
  ['completions', 'create'],
  ['embeddings', 'create'],
  ['moderations', 'create'],
  ['images', 'generate'],
];
const ANTHROPIC_TAILS = [
  ['messages', 'create'],
  ['messages', 'stream'],
  ['messages', 'countTokens'],
  ['completions', 'create'],
];
const GOOGLE_METHODS = new Set([
  'generateContent',
  'generateContentStream',
  'sendMessage',
  'sendMessageStream',
  'embedContent',
  'batchEmbedContents',
  'countTokens',
]);
const LANGCHAIN_METHODS = new Set([
  'invoke',
  'stream',
  'batch',
  'call',
  'predict',
  'predictMessages',
  'generate',
  'streamEvents',
]);
export const LANGCHAIN_PROVIDERS: Readonly<Record<string, string>> = {
  ChatOpenAI: 'openai',
  OpenAI: 'openai',
  AzureChatOpenAI: 'azure-openai',
  ChatAnthropic: 'anthropic',
  ChatGoogleGenerativeAI: 'google-ai',
  ChatVertexAI: 'google-ai',
  ChatMistralAI: 'mistral',
  ChatOllama: 'ollama',
  ChatGroq: 'groq',
  ChatCohere: 'cohere',
  ChatBedrockConverse: 'aws-bedrock',
  OpenAIEmbeddings: 'openai',
};
const VERCEL_AI = new Set([
  'generateText',
  'streamText',
  'generateObject',
  'streamObject',
  'embed',
  'embedMany',
]);
/** `@ai-sdk/openai` and friends: the model object names its provider. */
export const AI_SDK_PROVIDERS: Readonly<Record<string, string>> = {
  '@ai-sdk/openai': 'openai',
  '@ai-sdk/anthropic': 'anthropic',
  '@ai-sdk/google': 'google-ai',
  '@ai-sdk/google-vertex': 'google-ai',
  '@ai-sdk/mistral': 'mistral',
  '@ai-sdk/azure': 'azure-openai',
  '@ai-sdk/groq': 'groq',
  '@ai-sdk/amazon-bedrock': 'aws-bedrock',
  'ollama-ai-provider': 'ollama',
};

/** An AI request made with an SDK. `vercel`: the provider comes from the `model` argument. */
export function aiCall(lib: Lib): AiCall | 'vercel' | undefined {
  const { pkg, path } = lib;
  const made = path.includes('new') || path.includes('()');
  if (pkg === 'openai' && made && OPENAI_TAILS.some((t) => tail(path, t)))
    return { provider: path.includes('AzureOpenAI') ? 'azure-openai' : 'openai' };
  if (pkg === 'groq-sdk' && made && OPENAI_TAILS.some((t) => tail(path, t)))
    return { provider: 'groq' };
  if (pkg === '@anthropic-ai/sdk' && made && ANTHROPIC_TAILS.some((t) => tail(path, t)))
    return { provider: 'anthropic' };
  if (
    (pkg === '@google/generative-ai' ||
      pkg === '@google/genai' ||
      pkg === '@google-cloud/vertexai') &&
    made &&
    GOOGLE_METHODS.has(path[path.length - 1] ?? '')
  )
    return { provider: 'google-ai' };
  if (
    pkg === '@mistralai/mistralai' &&
    made &&
    (tail(path, ['chat', 'complete']) || tail(path, ['chat', 'stream']))
  )
    return { provider: 'mistral' };
  if (
    pkg === 'cohere-ai' &&
    made &&
    ['chat', 'generate', 'chatStream', 'embed'].includes(path[path.length - 1] ?? '')
  )
    return { provider: 'cohere' };
  if (
    pkg === 'ollama' &&
    ['chat', 'generate', 'embed', 'embeddings'].includes(path[path.length - 1] ?? '')
  )
    return { provider: 'ollama' };
  if (
    (pkg === 'langchain' || pkg.startsWith('@langchain/') || pkg.startsWith('langchain/')) &&
    path.includes('new')
  ) {
    const method = path[path.length - 1] ?? '';
    if (LANGCHAIN_METHODS.has(method) || method === 'embedQuery' || method === 'embedDocuments') {
      const cls = path[0] ?? '';
      return { provider: own(LANGCHAIN_PROVIDERS, cls) ?? `langchain:${cls}` };
    }
  }
  if (pkg === 'ai' && path.length === 1 && VERCEL_AI.has(path[0] ?? '')) return 'vercel';
  return undefined;
}

export function analyticsCall(lib: Lib): string | undefined {
  const { pkg, path } = lib;
  const last = path[path.length - 1] ?? '';
  if ((pkg === '@segment/analytics-node' || pkg === 'analytics-node') && path.includes('new'))
    return ['track', 'identify', 'page', 'group', 'alias', 'screen'].includes(last)
      ? 'segment'
      : undefined;
  if (
    pkg === '@segment/analytics-next' &&
    ['track', 'identify', 'page', 'group', 'alias'].includes(last)
  )
    return 'segment';
  if (pkg === 'posthog-node' && path.includes('new'))
    return ['capture', 'identify', 'alias', 'groupIdentify', 'captureException'].includes(last)
      ? 'posthog'
      : undefined;
  if (
    pkg === 'posthog-js' &&
    ['capture', 'identify', 'register', 'alias', 'setPersonProperties'].includes(last)
  )
    return 'posthog';
  if (pkg === 'mixpanel' || pkg === 'mixpanel-browser') {
    if (['track', 'alias', 'import', 'identify', 'track_batch'].includes(last)) return 'mixpanel';
    if (
      path.includes('people') &&
      ['set', 'set_once', 'append', 'union', 'increment'].includes(last)
    )
      return 'mixpanel';
  }
  if (pkg.startsWith('@amplitude/') && ['track', 'identify', 'logEvent'].includes(last))
    return 'amplitude';
  if (pkg === 'react-ga4' && ['event', 'send', 'set'].includes(last)) return 'google-analytics';
  return undefined;
}

export interface HttpCall {
  api: string;
  /** Index of the URL argument, or -1 when the URL is in the config object (argument 0). */
  url: number;
  /** Arguments that are sent (all of them are checked; this only names the request body). */
  body: number[];
}

const HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'request',
  'postForm',
  'putForm',
  'patchForm',
]);

export function httpCall(lib: Lib): HttpCall | undefined {
  const { pkg, path } = lib;
  const last = path[path.length - 1] ?? '';
  const isInstance = path.includes('create') || path.includes('extend');
  if (pkg === 'axios') {
    if ((path.length === 1 && path[0] === 'default') || (isInstance && last === '()'))
      return { api: 'axios', url: 0, body: [0] };
    if (HTTP_METHODS.has(last))
      return { api: 'axios', url: last === 'request' ? -1 : 0, body: [1] };
  }
  if (pkg === 'got' || pkg === 'ky') {
    if ((path.length === 1 && path[0] === 'default') || (isInstance && last === '()'))
      return { api: pkg, url: 0, body: [1] };
    if (HTTP_METHODS.has(last)) return { api: pkg, url: 0, body: [1] };
  }
  if (
    (pkg === 'node-fetch' || pkg === 'cross-fetch' || pkg === 'isomorphic-fetch') &&
    path[0] === 'default' &&
    path.length === 1
  )
    return { api: 'fetch', url: 0, body: [1] };
  if (pkg === 'undici' && (last === 'fetch' || last === 'request'))
    return { api: 'undici', url: 0, body: [1] };
  if (pkg === 'js' && path.length === 1 && path[0] === 'fetch')
    return { api: 'fetch', url: 0, body: [1] };
  return undefined;
}

export interface OrmCall {
  orm: string;
  /** `read`: gives a record; `list`: gives records; `write`: a storage sink. */
  op: 'read' | 'list' | 'write';
  entity?: string | undefined;
}

const PRISMA_READ = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'create',
  'update',
  'upsert',
  'delete',
]);
const PRISMA_LIST = new Set(['findMany', 'groupBy']);
const PRISMA_WRITE = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
]);
const TYPEORM_READ = new Set([
  'findOne',
  'findOneBy',
  'findOneOrFail',
  'findOneByOrFail',
  'preload',
]);
const TYPEORM_LIST = new Set(['find', 'findBy', 'findAndCount', 'findAndCountBy']);
const TYPEORM_WRITE = new Set(['save', 'insert', 'update', 'upsert']);
const SEQUELIZE_READ = new Set(['findByPk', 'findOne', 'findOrCreate', 'findCreateFind']);
const SEQUELIZE_LIST = new Set(['findAll', 'findAndCountAll']);
const SEQUELIZE_WRITE = new Set(['create', 'bulkCreate', 'update', 'upsert']);

/** Prisma, TypeORM, Sequelize and Drizzle calls on library objects. Writes are given as `write` too. */
export function ormCalls(lib: Lib): OrmCall[] {
  const { pkg, path } = lib;
  const last = path[path.length - 1] ?? '';
  const out: OrmCall[] = [];
  if (pkg === '@prisma/client' && path.includes('new') && path.length >= 2) {
    const model = path[path.length - 2] ?? '';
    if (model.startsWith('$')) return out;
    if (PRISMA_WRITE.has(last)) out.push({ orm: 'prisma', op: 'write', entity: model });
    if (PRISMA_READ.has(last)) out.push({ orm: 'prisma', op: 'read', entity: model });
    if (PRISMA_LIST.has(last)) out.push({ orm: 'prisma', op: 'list', entity: model });
    return out;
  }
  if (pkg === 'typeorm' && lib.entity !== undefined) {
    if (TYPEORM_WRITE.has(last)) out.push({ orm: 'typeorm', op: 'write', entity: lib.entity });
    if (TYPEORM_READ.has(last)) out.push({ orm: 'typeorm', op: 'read', entity: lib.entity });
    if (TYPEORM_LIST.has(last)) out.push({ orm: 'typeorm', op: 'list', entity: lib.entity });
    return out;
  }
  if (pkg === 'sequelize' && lib.entity !== undefined) {
    if (SEQUELIZE_WRITE.has(last)) out.push({ orm: 'sequelize', op: 'write', entity: lib.entity });
    if (SEQUELIZE_READ.has(last)) out.push({ orm: 'sequelize', op: 'read', entity: lib.entity });
    if (SEQUELIZE_LIST.has(last)) out.push({ orm: 'sequelize', op: 'list', entity: lib.entity });
    return out;
  }
  if (pkg.startsWith('drizzle-orm') && lib.entity !== undefined) {
    if (last === 'values' || last === 'set')
      out.push({ orm: 'drizzle', op: 'write', entity: lib.entity });
    if (last === 'findFirst') out.push({ orm: 'drizzle', op: 'read', entity: lib.entity });
    if (last === 'findMany' || last === 'from' || last === 'where' || last === 'limit')
      out.push({ orm: 'drizzle', op: 'list', entity: lib.entity });
  }
  return out;
}

/** Methods of a class of the project whose base is an ORM model (`extends Model`, `BaseEntity`). */
export function ormStatic(libBase: string, method: string): OrmCall['op'] | undefined {
  if (libBase === 'sequelize:Model') {
    if (SEQUELIZE_WRITE.has(method)) return 'write';
    if (SEQUELIZE_READ.has(method)) return 'read';
    if (SEQUELIZE_LIST.has(method)) return 'list';
  }
  if (libBase === 'typeorm:BaseEntity') {
    if (method === 'save' || method === 'insert' || method === 'update' || method === 'upsert')
      return 'write';
    if (TYPEORM_READ.has(method)) return 'read';
    if (TYPEORM_LIST.has(method)) return 'list';
  }
  return undefined;
}

export interface Endpoint {
  name: string;
  kind: 'ai_service' | 'analytics' | 'external_service';
}

/** Hosts of AI and analytics APIs. Only the host is ever looked at; the URL is not kept. */
export function knownEndpoint(host: string): Endpoint | undefined {
  const h = host.toLowerCase();
  const ai: [RegExp, string][] = [
    [/^api\.openai\.com$/, 'openai'],
    [/\.openai\.azure\.com$/, 'azure-openai'],
    [/^api\.anthropic\.com$/, 'anthropic'],
    [/^generativelanguage\.googleapis\.com$/, 'google-ai'],
    [/aiplatform\.googleapis\.com$/, 'google-ai'],
    [/^api\.mistral\.ai$/, 'mistral'],
    [/^api\.groq\.com$/, 'groq'],
    [/^openrouter\.ai$/, 'openrouter'],
    [/^api\.cohere\.(?:ai|com)$/, 'cohere'],
    [/^api\.deepseek\.com$/, 'deepseek'],
    [/^api\.perplexity\.ai$/, 'perplexity'],
    [/^api\.x\.ai$/, 'xai'],
    [/^api-inference\.huggingface\.co$/, 'huggingface'],
  ];
  for (const [re, name] of ai) if (re.test(h)) return { name, kind: 'ai_service' };
  const analytics: [RegExp, string][] = [
    [/(?:^|\.)google-analytics\.com$/, 'google-analytics'],
    [/^api\.segment\.io$/, 'segment'],
    [/(?:^|\.)posthog\.com$/, 'posthog'],
    [/^api(?:-eu)?\.mixpanel\.com$/, 'mixpanel'],
    [/^api2?\.amplitude\.com$/, 'amplitude'],
  ];
  for (const [re, name] of analytics) if (re.test(h)) return { name, kind: 'analytics' };
  return serviceOfHost(h);
}

export const HASH_NAME = /hash|sha\d*|md5|digest|hmac|blake|argon|bcrypt|scrypt|haszuj/i;
export const ENCRYPT_NAME = /encrypt|cipher|szyfr|seal/i;
export const MASK_NAME =
  /mask|redact|anonymi[sz]|obfuscat|scrub|censor|maskuj|ukryj|pseudonimi|pseudonymi|zanonimizuj|truncate/i;

/** PHP functions that give a value with nothing of their arguments. */
export const PHP_CLEAN = new Set([
  'strlen',
  'mb_strlen',
  'count',
  'sizeof',
  'is_string',
  'is_numeric',
  'is_int',
  'is_array',
  'is_object',
  'is_null',
  'is_email',
  'in_array',
  'array_key_exists',
  'preg_match',
  'strpos',
  'stripos',
  'str_contains',
  'str_starts_with',
  'str_ends_with',
  'function_exists',
  'class_exists',
  'method_exists',
  'current_time',
  'time',
  'date',
  'gmdate',
  'wp_verify_nonce',
  'check_ajax_referer',
  'current_user_can',
  'is_admin',
  'get_option',
  'array_keys',
  'gettype',
  'get_class',
  'uniqid',
  'wp_generate_uuid4',
  'rand',
  'mt_rand',
  'random_int',
]);

/**
 * PHP functions that only escape or clean the text they are given, in small letters. The value is still
 * there, and nothing else is.
 */
export const PHP_ESCAPE = new Set(
  [
    'addslashes addcslashes stripslashes htmlspecialchars htmlspecialchars_decode htmlentities',
    'html_entity_decode strip_tags nl2br quotemeta preg_quote mysqli_real_escape_string',
    'mysqli_escape_string pg_escape_string pg_escape_literal sqlite_escape_string',
    // WordPress and WooCommerce
    'esc_html esc_attr esc_textarea esc_js esc_xml esc_url esc_url_raw esc_sql wp_slash wp_unslash',
    'wp_specialchars wp_specialchars_decode wp_strip_all_tags wp_kses wp_kses_post wp_kses_data',
    'sanitize_text_field sanitize_textarea_field sanitize_email sanitize_key sanitize_title',
    'sanitize_user sanitize_file_name normalize_whitespace remove_accents wc_clean',
    'wc_sanitize_textarea wc_strtolower',
    // PrestaShop
    'psql bqsql',
  ]
    .join(' ')
    .split(' '),
);

/** PHP functions whose result carries their arguments as they are. */
export const PHP_PASS = new Set([
  'json_encode',
  'wp_json_encode',
  'json_decode',
  'serialize',
  'unserialize',
  'maybe_serialize',
  'maybe_unserialize',
  'print_r',
  'var_export',
  'implode',
  'join',
  'sprintf',
  'vsprintf',
  'strval',
  'intval',
  'floatval',
  'trim',
  'ltrim',
  'rtrim',
  'strtolower',
  'strtoupper',
  'mb_strtolower',
  'mb_strtoupper',
  'ucfirst',
  'ucwords',
  'lcfirst',
  'sanitize_text_field',
  'sanitize_email',
  'sanitize_textarea_field',
  'sanitize_key',
  'esc_html',
  'esc_attr',
  'esc_url',
  'esc_sql',
  'wc_clean',
  'wp_unslash',
  'stripslashes',
  'addslashes',
  'htmlspecialchars',
  'htmlentities',
  'strip_tags',
  'urlencode',
  'rawurlencode',
  'http_build_query',
  'base64_encode',
  'base64_decode',
  'array_merge',
  'array_merge_recursive',
  'array_values',
  'array_filter',
  'array_slice',
  'array_reverse',
  'array_unique',
  'array_combine',
  'array_pad',
  'array_replace',
  'reset',
  'end',
  'current',
  'array_shift',
  'array_pop',
  'nl2br',
  'wpautop',
  'number_format',
  'filter_var',
  'iconv',
  'mb_convert_encoding',
  'wc_format_phone_number',
  'wc_sanitize_phone_number',
  'array_column',
  'str_pad',
  'wordwrap',
  'strrev',
  'array_flip',
  'utf8_encode',
  'apply_filters',
]);

export const PHP_HASH = new Set([
  'hash',
  'md5',
  'sha1',
  'crc32',
  'hash_hmac',
  'password_hash',
  'crypt',
  'wp_hash',
  'wp_hash_password',
  'hash_file',
]);
export const PHP_ENCRYPT = new Set([
  'openssl_encrypt',
  'sodium_crypto_secretbox',
  'sodium_crypto_box_seal',
  'sodium_crypto_aead_xchacha20poly1305_ietf_encrypt',
  'sodium_crypto_box',
]);

/** WooCommerce hooks and what their callbacks get. `order_id`, `order`, `posted`: argument roles. */
export const WOO_HOOKS: readonly {
  match: RegExp;
  args: ('order_id' | 'order' | 'posted' | 'other')[];
}[] = [
  { match: /^woocommerce_checkout_order_processed$/, args: ['order_id', 'posted', 'order'] },
  { match: /^woocommerce_new_order$/, args: ['order_id', 'order'] },
  { match: /^woocommerce_update_order$/, args: ['order_id', 'order'] },
  { match: /^woocommerce_thankyou(?:_.*)?$/, args: ['order_id'] },
  { match: /^woocommerce_payment_complete$/, args: ['order_id'] },
  { match: /^woocommerce_order_status_changed$/, args: ['order_id', 'other', 'other', 'order'] },
  { match: /^woocommerce_order_status_[a-z_-]+$/, args: ['order_id', 'order'] },
  { match: /^woocommerce_checkout_update_order_meta$/, args: ['order_id', 'posted'] },
  { match: /^woocommerce_checkout_create_order$/, args: ['order', 'posted'] },
  { match: /^woocommerce_store_api_checkout_order_processed$/, args: ['order'] },
  { match: /^woocommerce_before_order_object_save$/, args: ['order'] },
  { match: /^woocommerce_checkout_posted_data$/, args: ['posted'] },
  { match: /^woocommerce_created_customer$/, args: ['other', 'posted'] },
  { match: /^woocommerce_order_refunded$/, args: ['order_id'] },
];

/** PrestaShop hook parameter keys and the object class behind each. */
export const PRESTA_PARAM_CLASSES: Readonly<Record<string, string>> = {
  order: 'Order',
  customer: 'Customer',
  cart: 'Cart',
  address: 'Address',
  newCustomer: 'Customer',
};

/** `hookActionObjectXAddAfter` and friends: `$params['object']` is an object of class X. */
export function prestaObjectClass(hook: string): string | undefined {
  const m = /^hookActionObject([A-Z][A-Za-z]*?)(?:Add|Update|Delete)(?:After|Before)$/.exec(hook);
  return m?.[1];
}

/** Classes of WooCommerce, WordPress and PrestaShop whose objects hold personal data. */
export const PHP_RECORD_CLASSES: Readonly<Record<string, { entity: string; origin: string }>> = {
  wc_order: { entity: 'WC_Order', origin: 'woocommerce' },
  wc_order_refund: { entity: 'WC_Order', origin: 'woocommerce' },
  wc_customer: { entity: 'WC_Customer', origin: 'woocommerce' },
  wp_user: { entity: 'WP_User', origin: 'wordpress' },
  address: { entity: 'Address', origin: 'prestashop' },
  customer: { entity: 'Customer', origin: 'prestashop' },
  order: { entity: 'Order', origin: 'prestashop' },
  cart: { entity: 'Cart', origin: 'prestashop' },
};

/** Personal fields of known objects, for an object passed whole (`print_r($order, true)`). */
export const KNOWN_ENTITY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  WC_Order: [
    'billing_first_name',
    'billing_last_name',
    'billing_email',
    'billing_phone',
    'billing_address_1',
    'billing_city',
    'billing_postcode',
    'shipping_first_name',
    'shipping_last_name',
    'shipping_address_1',
    'customer_ip_address',
  ],
  WC_Customer: ['email', 'first_name', 'last_name', 'billing_phone', 'billing_address_1'],
  WP_User: ['user_email', 'display_name', 'first_name', 'last_name'],
  Address: ['firstname', 'lastname', 'address1', 'postcode', 'city', 'phone', 'phone_mobile'],
  Customer: ['firstname', 'lastname', 'email', 'birthday'],
};
