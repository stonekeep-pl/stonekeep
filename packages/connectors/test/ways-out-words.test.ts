/** A refusal says what a way out of the transaction is, not only its technical name. */
import { expect, it } from 'vitest';
import { wayPl } from '../src/orchestrator.js';

it.each([
  ['dblink', 'rozszerzenie dblink, które wysyła zapytania do innej bazy'],
  ['COPY TO PROGRAM', 'uruchamia program na serwerze bazy, a to konto ma do niego prawo'],
  ['COPY TO PROGRAM (SECURITY DEFINER)', 'funkcja z prawami administratora (SECURITY DEFINER)'],
  ['postgres_fdw', 'postgres_fdw, które daje dostęp do tabel na innym serwerze'],
  ['file_fdw', 'czyta pliki serwera i uruchamia programy'],
  ['http', 'rozszerzenie http, które wysyła zapytania do internetu'],
  ['pg_net', 'rozszerzenie pg_net, które wysyła zapytania do internetu'],
  ['plperlu', 'język plperlu, w którym funkcja może zrobić wszystko'],
  ['plpython3u', 'język plpython3u, w którym funkcja może zrobić wszystko'],
  ['pg_cron', 'pg_cron (rozszerzenie, język albo sterownik innego serwera)'],
])('%s', (name, words) => {
  expect(wayPl(name)).toContain(words);
});

it('a function with the rights of an administrator is not called a right of this account', () => {
  expect(wayPl('COPY TO PROGRAM (SECURITY DEFINER)')).not.toContain('to konto');
});
