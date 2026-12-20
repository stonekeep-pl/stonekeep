/**
 * Looks for a text in every column of every table of one database, without knowing what any of them
 * means. The other tools say what they think they removed; this says what is still there.
 *
 *   node search.mjs <mysql url> <text> [<text>…]
 */
import { createRequire } from 'node:module';
import { within } from './lib.mjs';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const mysql = require('mysql2/promise');

export async function search(url, texts) {
  const c = await mysql.createConnection({ uri: url, charset: 'utf8mb4' });
  return within('the search of the whole database', c, () => look(c, texts));
}

async function look(c, texts) {
  try {
    const [columns] = await c.query(
      `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c FROM information_schema.COLUMNS c
         JOIN information_schema.TABLES t USING (TABLE_SCHEMA, TABLE_NAME)
        WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
          AND c.DATA_TYPE IN ('char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext', 'json')
        ORDER BY 1, 2`,
    );
    const out = {};
    for (const { t, c: column } of columns) {
      const q = (x) => `\`${x.replaceAll('`', '``')}\``;
      const [[r]] = await c.query(
        `SELECT ${texts
          .map(() => `SUM(INSTR(LOWER(${q(column)}), LOWER(?)) > 0)`)
          .map((x, i) => `${x} AS n${i}`)
          .join(', ')} FROM ${q(t)}`,
        texts,
      );
      const found = texts.flatMap((x, i) =>
        Number(r[`n${i}`] ?? 0) > 0 ? [`${x}: ${r[`n${i}`]}`] : [],
      );
      if (found.length > 0) out[`${t}.${column}`] = found.join(', ');
    }
    return out;
  } finally {
    await c.end();
  }
}

if (process.argv[1]?.endsWith('search.mjs')) {
  const [, , url, ...texts] = process.argv;
  for (const [place, found] of Object.entries(await search(url, texts)))
    process.stdout.write(`${place}  ${found}\n`);
}
