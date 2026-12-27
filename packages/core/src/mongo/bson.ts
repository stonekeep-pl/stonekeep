/** Values of documents: what type one is, without ever printing it; and how one is written into a copy. */
import type { Doc } from './driver.js';

/** The marks (`_bsontype`) of the classes of the `bson` package, and the short name printed for each. */
const BSON: Readonly<Record<string, string>> = {
  ObjectId: 'objectId',
  ObjectID: 'objectId',
  Decimal128: 'decimal',
  Long: 'long',
  Double: 'double',
  Int32: 'int',
  Binary: 'binary',
  UUID: 'binary',
  Timestamp: 'timestamp',
  MinKey: 'minKey',
  MaxKey: 'maxKey',
  BSONRegExp: 'regex',
  BSONSymbol: 'symbol',
  Code: 'code',
  DBRef: 'dbRef',
};

/**
 * The class of the `bson` package, by its mark. The mark of a real class is on its prototype; a document
 * that has a field of its own called `_bsontype` is an ordinary document, whatever stands in the field.
 */
const bsonClass = (value: object): string | undefined => {
  if (Object.hasOwn(value, '_bsontype')) return undefined;
  const mark = (value as { _bsontype?: unknown })._bsontype;
  return typeof mark === 'string' && Object.hasOwn(BSON, mark) ? mark : undefined;
};

/** One of a fixed list of words. Never anything of the value itself. */
export function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (value instanceof RegExp) return 'regex';
  if (value instanceof Uint8Array) return 'binary';
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'bigint':
      return 'long';
    case 'boolean':
      return 'boolean';
    case 'object':
      return BSON[bsonClass(value) ?? ''] ?? 'object';
    default:
      return 'unknown';
  }
}

export const isPlainObject = (value: unknown): value is Doc => typeOf(value) === 'object';

const text = (value: object): string => {
  const { toHexString } = value as { toHexString?: unknown };
  return typeof toHexString === 'function'
    ? String((toHexString as () => unknown).call(value))
    : (value as { toString: () => string }).toString();
};

/**
 * A scalar as type and text, to tell whether two keys are the same value of the same type. The string
 * `"42"` and the number 42 are different keys, as are an ObjectId and the string of its digits. Numbers of
 * every numeric type are one kind: MongoDB compares them by their value. `undefined`: not a scalar.
 */
export function keyOf(value: unknown): string | undefined {
  const type = typeOf(value);
  switch (type) {
    case 'string':
      return `s:${value as string}`;
    case 'number':
    case 'long':
    case 'double':
    case 'int':
    case 'decimal': {
      const n = typeof value === 'object' && value !== null ? text(value) : String(value);
      // 42, 42.0 and Decimal128("42") are equal for the server
      return `n:${/^-?\d+(?:\.\d+)?$/.test(n) ? n.replace(/\.0+$|(\.\d*?[1-9])0+$/, '$1') : n}`;
    }
    case 'boolean':
      return `b:${String(value)}`;
    case 'date':
      return `d:${String((value as Date).getTime())}`;
    case 'objectId':
      return `o:${text(value as object).toLowerCase()}`;
    case 'binary':
      return `x:${binaryText(value)}`;
    default:
      return undefined;
  }
}

function binaryText(value: unknown): string {
  const bytes =
    value instanceof Uint8Array ? value : (value as { buffer?: unknown } | undefined)?.buffer;
  return bytes instanceof Uint8Array ? Buffer.from(bytes).toString('base64') : '';
}

/**
 * Every value that stands at a dotted path, the way a query of MongoDB reads the path: an array on the way
 * is entered, and an array at the end gives its elements. A position in an array written as a number
 * (`pozycje.0.sku`) is not read as a position here; the config has no use for one.
 */
export function valuesAt(doc: unknown, path: string): unknown[] {
  let here: unknown[] = [doc];
  for (const step of path.split('.')) {
    const next: unknown[] = [];
    for (const value of here) {
      for (const one of Array.isArray(value) ? value : [value])
        if (isPlainObject(one) && Object.hasOwn(one, step)) next.push(one[step]);
    }
    here = next;
  }
  return here.flatMap((value) => (Array.isArray(value) ? (value as unknown[]) : [value]));
}

/**
 * A value as it is written into a copy: JSON with the types of BSON kept in the way of Extended JSON
 * (`{"$oid": …}`, `{"$date": …}`, `{"$numberDecimal": …}`, `{"$numberLong": …}`, `{"$binary": …}`,
 * `{"$ref": …, "$id": …}`, `{"$code": …}`, `{"$minKey": 1}`, `{"$maxKey": 1}`).
 */
export function toExport(value: unknown, depth = 0): unknown {
  if (depth > 100) return { $tooDeep: true };
  const type = typeOf(value);
  switch (type) {
    case 'null':
    case 'undefined':
      return null;
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : { $numberDouble: String(value) };
    case 'array':
      return (value as unknown[]).map((v) => toExport(v, depth + 1));
    case 'object':
      return Object.fromEntries(
        Object.entries(value as Doc).map(([k, v]) => [k, toExport(v, depth + 1)]),
      );
    case 'date': {
      const time = (value as Date).getTime();
      return { $date: Number.isNaN(time) ? null : (value as Date).toISOString() };
    }
    case 'objectId':
      return { $oid: text(value as object) };
    case 'decimal':
      return { $numberDecimal: text(value as object) };
    case 'long':
      return { $numberLong: typeof value === 'bigint' ? String(value) : text(value as object) };
    case 'double':
      return { $numberDouble: text(value as object) };
    case 'int':
      return { $numberInt: text(value as object) };
    case 'binary': {
      const subType = (value as { sub_type?: unknown }).sub_type;
      return {
        $binary: {
          base64: binaryText(value),
          subType: typeof subType === 'number' ? subType.toString(16).padStart(2, '0') : '00',
        },
      };
    }
    // The classes below print themselves as "[object Object]", so their fields are read, as Extended JSON
    // names them. A regular expression comes from the driver as a RegExp of JS and goes to `default`.
    case 'minKey':
      return { $minKey: 1 };
    case 'maxKey':
      return { $maxKey: 1 };
    case 'code': {
      const { code, scope } = value as { code?: unknown; scope?: unknown };
      return {
        $code: typeof code === 'string' ? code : '',
        ...(scope !== null && scope !== undefined ? { $scope: toExport(scope, depth + 1) } : {}),
      };
    }
    case 'dbRef': {
      const { collection, oid, db } = value as {
        collection?: unknown;
        oid?: unknown;
        db?: unknown;
      };
      return {
        $ref: typeof collection === 'string' ? collection : '',
        $id: toExport(oid, depth + 1),
        ...(typeof db === 'string' && db.length > 0 ? { $db: db } : {}),
      };
    }
    default: {
      if (type === 'regex' && !(value instanceof RegExp)) {
        const { pattern, options } = value as { pattern?: unknown; options?: unknown };
        return {
          $regularExpression: {
            pattern: typeof pattern === 'string' ? pattern : '',
            options: typeof options === 'string' ? options : '',
          },
        };
      }
      // a regular expression of JS, a timestamp, a symbol: the type is said, the text is what it prints
      return { $bson: type, text: text(value as object) };
    }
  }
}
