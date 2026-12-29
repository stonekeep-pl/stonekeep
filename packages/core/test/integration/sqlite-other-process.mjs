// Another program with the same SQLite file open: a process of its own, as the shop's application is.
// Two SQLite libraries in ONE process do not see each other's locks on Linux and macOS (POSIX locks belong to
// the process), so a second connection of the test's own process would prove nothing with `better-sqlite3`.
//
//   node sqlite-other-process.mjs <file>            statements as JSON lines on stdin, answers on stdout
//   node sqlite-other-process.mjs <file> <sql>      one statement, the answer, and the end
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline';

const [, , path, once] = process.argv;
// As most programs open a file: the keys are declared and not enforced, and nobody waits for a lock.
const db = new DatabaseSync(path, { enableForeignKeyConstraints: false, timeout: 0 });
const run = (sql, rows) => {
  try {
    return rows ? { rows: db.prepare(sql).all() } : (db.exec(sql), {});
  } catch (error) {
    return { error: `${String(error?.code ?? '')} ${String(error?.message ?? error)}` };
  }
};
const say = (answer) =>
  process.stdout.write(
    `${JSON.stringify(answer, (_, v) => (typeof v === 'bigint' ? Number(v) : v))}\n`,
  );

if (once !== undefined) {
  say(run(once, false));
  db.close();
} else {
  say({ ready: true });
  for await (const line of createInterface({ input: process.stdin })) {
    const { sql, rows, end } = JSON.parse(line);
    if (end === true) break;
    say(run(sql, rows === true));
  }
  db.close();
}
