// Stands in for the list of types in `yaml`. The types of YAML 1.1 (dates, binary data, sets) decide how a
// value is read, and the page reads names only, so under YAML 1.2 they pass through as they are. A file that
// declares YAML 1.1 may name a field differently ("yes" is a boolean there): it is listed as not read.
import { schema } from '../../../core/node_modules/yaml/browser/dist/schema/core/schema.js';

const bezZmian = (nazwa, collection) => [
  `tag:yaml.org,2002:${nazwa}`,
  { tag: `tag:yaml.org,2002:${nazwa}`, collection, resolve: (x) => x },
];
export const coreKnownTags = Object.fromEntries([
  bezZmian('binary'),
  bezZmian('timestamp'),
  bezZmian('omap', 'seq'),
  bezZmian('pairs', 'seq'),
  bezZmian('set', 'map'),
]);
export function getTags(_, nazwa) {
  if (nazwa !== 'core') throw new Error(`YAML ${nazwa}`);
  return schema.slice();
}
