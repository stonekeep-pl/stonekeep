/**
 * A stand-in for the recipients of data, on 127.0.0.1 only: no request ever leaves the machine and no
 * real AI service is called. It remembers which fields arrived, never their values. A field is
 * recognised by its synthetic value, so it is also found inside a sentence.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Receiver {
  url: string;
  /** Path of the request → names of the fields that arrived there. */
  received: Map<string, Set<string>>;
  close(): Promise<void>;
}

export async function startReceiver(
  synthetic: Readonly<Record<string, string>>,
): Promise<Receiver> {
  const received = new Map<string, Set<string>>();
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (part: string) => (body += part));
    req.on('end', () => {
      const path = req.url ?? '/';
      const names = received.get(path) ?? new Set();
      for (const [name, value] of Object.entries(synthetic))
        if (body.includes(value)) names.add(name);
      received.set(path, names);
      res.setHeader('content-type', 'application/json');
      res.end('{"choices":[{"message":{"content":"ok"}}],"content":[]}');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
