/**
 * Text of a project file into a value. The parsers quote the line they stop at, and that can be a pasted
 * address, a key, or any file that a link leads to. Here an error says where, never what.
 */
import { LineCounter, parseDocument } from 'yaml';

export function parseYamlText(
  text: string,
  options: { schema?: 'core'; uniqueKeys?: false } = {},
): unknown {
  const counter = new LineCounter();
  let doc: ReturnType<typeof parseDocument>;
  try {
    doc = parseDocument(text, {
      ...options,
      prettyErrors: false,
      // a warning would be printed with the whole line; an error is thrown only for a second document
      logLevel: 'error',
      lineCounter: counter,
    });
  } catch {
    throw new Error('not valid YAML (nested too deeply)');
  }
  const [first] = doc.errors;
  if (first)
    throw new Error(`not valid YAML (line ${Math.max(1, counter.linePos(first.pos[0]).line)})`);
  try {
    return doc.toJS() as unknown;
  } catch {
    throw new Error('not valid YAML (an alias that points nowhere, or too many of them)');
  }
}
