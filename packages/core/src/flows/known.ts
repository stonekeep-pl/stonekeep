/**
 * The operations of the language that `propagate.ts` understands. Only they keep what is known of a
 * value: any other call may have changed the object it got.
 *
 * A name alone proves nothing. A function counts only when it is the global one, not hidden by a
 * declaration or an import of the file, or when it is imported from the module of Node.js that has
 * it. A method counts only on a value that is known to be a text, a list or a map. And the
 * arguments must fit the form below; otherwise the call is read like any unknown one.
 *
 * Form, one letter per argument, all of them optional, `*` repeats the last:
 *  - `d` data: anything but a function;
 *  - `c` a callback: its body is read, and a function that cannot be read may change what it gets;
 *  - `e` data or a callback;
 *  - `n` nothing that matters: a value written out in the code, such as `null` or `undefined`.
 */
export type Form = string;

export const KNOWN_FUNCTIONS: Readonly<Record<string, Form>> = {
  'Array.from': 'dcn',
  'Array.isArray': 'd',
  Boolean: 'd',
  'Buffer.from': 'dd',
  'JSON.parse': 'dc',
  'JSON.stringify': 'ded',
  Number: 'd',
  'Object.assign': 'd*',
  'Object.entries': 'd',
  'Object.freeze': 'd',
  'Object.fromEntries': 'd',
  'Object.getOwnPropertyNames': 'd',
  'Object.keys': 'd',
  'Object.seal': 'd',
  'Object.values': 'd',
  'Promise.all': 'd',
  'Promise.allSettled': 'd',
  'Promise.any': 'd',
  'Promise.race': 'd',
  'Promise.resolve': 'd',
  String: 'd',
  btoa: 'd',
  decodeURIComponent: 'd',
  encodeURI: 'd',
  encodeURIComponent: 'd',
  parseFloat: 'd',
  parseInt: 'dd',
  structuredClone: 'dd',
  'util.format': 'd*',
  'util.inspect': 'dn',
};

/** Functions that are not global: the import must name one of these modules. */
export const MODULES: Readonly<Record<string, readonly string[]>> = {
  util: ['util', 'node:util'],
  Buffer: ['buffer', 'node:buffer'],
};

/** Classes of the language whose objects keep what they get in a known place. */
export const KNOWN_CLASSES: Readonly<Record<string, Form>> = {
  AggregateError: 'ddd',
  Array: 'd*',
  Blob: 'dd',
  Date: 'd*',
  Error: 'dd',
  FormData: '',
  Headers: 'd',
  Map: 'd',
  Number: 'd',
  RangeError: 'dd',
  Request: 'dd',
  Set: 'd',
  String: 'd',
  TypeError: 'dd',
  URL: 'dd',
  URLSearchParams: 'd',
};

/**
 * What a value is known to be. `unknown`: only its callbacks and what is put into it matter, the
 * object itself holds nothing that is followed.
 */
export type Kind = 'text' | 'list' | 'map' | 'url' | 'unknown';

const ITERATORS: Readonly<Record<string, Form>> = {
  every: 'cn',
  filter: 'cn',
  find: 'cn',
  findIndex: 'cn',
  findLast: 'cn',
  findLastIndex: 'cn',
  flatMap: 'cn',
  forEach: 'cn',
  map: 'cn',
  reduce: 'cd',
  reduceRight: 'cd',
  some: 'cn',
  sort: 'c',
  toSorted: 'c',
};

export const KNOWN_METHODS: Readonly<Record<Kind, Readonly<Record<string, Form>>>> = {
  text: {
    at: 'd',
    charAt: 'd',
    charCodeAt: 'd',
    codePointAt: 'd',
    concat: 'd*',
    endsWith: 'dd',
    getTime: '',
    includes: 'dd',
    indexOf: 'dd',
    lastIndexOf: 'dd',
    localeCompare: 'ddd',
    match: 'd',
    matchAll: 'd',
    normalize: 'd',
    padEnd: 'dd',
    padStart: 'dd',
    repeat: 'd',
    replace: 'de',
    replaceAll: 'de',
    slice: 'dd',
    split: 'dd',
    startsWith: 'dd',
    substr: 'dd',
    substring: 'dd',
    test: 'd',
    toDateString: '',
    toISOString: '',
    toJSON: '',
    toLocaleDateString: 'dd',
    toLocaleLowerCase: 'd',
    toLocaleString: 'dd',
    toLocaleUpperCase: 'd',
    toLowerCase: '',
    toString: 'd',
    toUTCString: '',
    toUpperCase: '',
    trim: '',
    trimEnd: '',
    trimStart: '',
    valueOf: '',
  },
  list: {
    ...ITERATORS,
    add: 'd',
    at: 'd',
    clear: '',
    concat: 'd*',
    copyWithin: 'ddd',
    delete: 'd',
    entries: '',
    fill: 'ddd',
    flat: 'd',
    has: 'd',
    includes: 'dd',
    indexOf: 'dd',
    join: 'd',
    keys: '',
    lastIndexOf: 'dd',
    pop: '',
    push: 'd*',
    reverse: '',
    shift: '',
    slice: 'dd',
    splice: 'd*',
    toReversed: '',
    toString: '',
    unshift: 'd*',
    values: '',
  },
  map: {
    append: 'ddd',
    clear: '',
    delete: 'dd',
    entries: '',
    forEach: 'cn',
    get: 'd',
    getAll: 'd',
    has: 'dd',
    keys: '',
    set: 'ddd',
    toString: '',
    values: '',
  },
  url: { toString: '' },
  unknown: {
    ...ITERATORS,
    add: 'd',
    append: 'ddd',
    catch: 'c',
    finally: 'c',
    push: 'd*',
    set: 'ddd',
    then: 'cc',
    unshift: 'd*',
  },
};
