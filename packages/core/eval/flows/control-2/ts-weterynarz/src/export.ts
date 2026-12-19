import { createCipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { Owner } from './models';

const KEY = Buffer.from(process.env.EXPORT_KEY ?? '', 'hex');

function encryptField(value: string): string {
  const iv = randomBytes(16);
  const c = createCipheriv('aes-256-cbc', KEY, iv);
  return Buffer.concat([iv, c.update(value, 'utf8'), c.final()]).toString('base64');
}

export async function dumpOwners(file: string) {
  const owners = await Owner.findAll();
  const rows = owners.map((o) => encryptField(o.email));
  fs.writeFileSync(file, rows.join('\n')); // EXPECT: contact -> export [encrypt]
  const ids = owners.map((o) => o.id);
  fs.writeFileSync(`${file}.ids`, ids.join('\n')); // EXPECT-NONE
}
