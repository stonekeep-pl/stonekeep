import type { EngineContext } from '@stonekeep/core/engine';

/** An id of hers in the shop's own database: then nothing has to be compared. */
const LINKED = ['customerId', 'userId', 'externalId', 'extCustomerId'];
const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Services that are searched by the address alone, and the columns of the person's table that would say
 * whose a record is. Without them every record is asked about. Undefined when there is nothing to propose.
 */
export function identityHint(ctx: EngineContext): string | undefined {
  const { saas, subject } = ctx.connector.config;
  const blind = saas.filter((entry) => {
    const { identity } = entry as { identity?: unknown };
    if (typeof identity !== 'object' || identity === null) return false;
    const has = (field: string): boolean => Object.hasOwn(identity, field);
    const named = has('name') || (has('firstName') && has('lastName'));
    return has('email') && !named && !LINKED.some(has);
  });
  if (blind.length === 0) return undefined;
  const table = plain(subject.table);
  const columns = (rule: string): string[] =>
    (ctx.pii.datamap?.fields ?? [])
      .filter((f) => f.rule === rule)
      .filter((f) => [table, table.replace(/s$/, '')].includes(plain(f.entity)))
      .map((f) => f.field);
  const named = (pattern: RegExp): string | undefined =>
    columns('person-name').find((c) => pattern.test(plain(c)));
  // A first name alone is too little to tell two people apart: the whole name, or both its parts.
  const whole = named(
    /^(?:name|fullname|displayname|imieinazwisko|imienazwisko|nazwiskoimie|nazwiskoiimie)$/,
  );
  const first = named(/^(?:firstname|givenname|fname|imie)$/);
  const last = named(/^(?:lastname|familyname|surname|lname|nazwisko)$/);
  const name =
    whole !== undefined
      ? `name: { column: ${whole} }`
      : first !== undefined && last !== undefined
        ? `firstName: { column: ${first} }, lastName: { column: ${last} }`
        : undefined;
  const [phone] = columns('phone');
  const lines = [
    ...(name === undefined ? [] : [name]),
    ...(phone === undefined ? [] : [`phone: { column: ${phone} }`]),
  ];
  const services = blind.map((s) => s.name ?? s.type).join(', ');
  const why = `Sam adres e-mail nie dowodzi, czyj to wpis, więc program zapyta o każdy wpis znaleziony w: ${services}.`;
  return name === undefined
    ? `${why} Żeby pytał rzadziej, dopisz w konfiguracji łącznika, w sekcji identity, kolumnę z imieniem i nazwiskiem (name) albo dwie kolumny (firstName i lastName). Telefon jej nie zastąpi: dzieli go cała rodzina.`
    : `${why} Żeby pytał rzadziej, dopisz w konfiguracji łącznika, w sekcji identity: ${lines.join(', ')}. Te kolumny program tylko porównuje z wpisem.`;
}
