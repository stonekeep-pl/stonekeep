// Writes a manifest of a built site: path, size and SHA-256 of every file, sorted by path.
//   node packages/site/manifest.mjs packages/site/dist manifest.json
// The release compares the files it uploads with this list, so it must be byte-stable.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , dir, out] = process.argv;
if (!dir || !out) {
  console.error('usage: node manifest.mjs <dist> <manifest.json>');
  process.exit(2);
}

const files = [];
const walk = (rel) => {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(path);
    else if (e.isFile()) {
      const bytes = readFileSync(join(dir, path));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      files.push({ path, size: bytes.length, sha256 });
    } else {
      console.error(`error: ${path} is not a regular file`);
      process.exit(1);
    }
  }
};
walk('');
files.sort((a, b) => (a.path < b.path ? -1 : 1));
writeFileSync(out, `${JSON.stringify({ version: 1, files }, null, 2)}\n`);
console.log(`${files.length} files`);
