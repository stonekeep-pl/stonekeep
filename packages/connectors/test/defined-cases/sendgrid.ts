import { HttpResponse, type RequestHandler } from 'msw';
import { sendgrid } from '../../src/defined/services/sendgrid.js';
import type { Case } from '../defined-cases.js';
import { Standin, type Person } from '../defined-fakes.js';

const KEY = 'SG.standin0000000000000.0000000000000000000000000000000000000000000';
const fault = (status: number, message: string): Response =>
  HttpResponse.json({ errors: [{ field: null, message }] }, { status });

/**
 * SendGrid marketing contacts as the published specification describes them: the search answers
 * with an object keyed by the address, 404 when nobody is found, and a deletion is only a job.
 */
export class FakeSendgrid extends Standin {
  readonly host = 'https://sendgrid.test';
  protected readonly auth = ['authorization', `Bearer ${KEY}`] as const;
  /** Deletion jobs that were accepted. The stand-in runs them at once. */
  jobs: string[] = [];
  protected refused(): Response {
    return fault(401, 'authorization required');
  }
  contact(p: Person): Record<string, unknown> {
    return {
      id: p.id,
      first_name: p.first,
      last_name: p.last,
      unique_name: null,
      email: p.email.toLowerCase(),
      alternate_emails: [],
      phone_number: p.phone ?? null,
      city: 'Warszawa',
      country: 'PL',
      list_ids: [],
      segment_ids: [],
      custom_fields: {},
      created_at: '2026-01-05T10:00:00Z',
      updated_at: '2026-01-05T10:00:00Z',
      _metadata: { self: `https://api.sendgrid.com/v3/marketing/contacts/${p.id}` },
    };
  }
  handlers(): RequestHandler[] {
    return [
      this.on('get', '/v3/scopes', () =>
        HttpResponse.json({ scopes: ['marketing.read', 'mail.send'] }),
      ),
      this.on('post', '/v3/marketing/contacts/search/emails', async ({ request }) => {
        const body = (await request.json().catch(() => ({}))) as { emails?: unknown };
        const emails = Array.isArray(body.emails) ? body.emails : [];
        if (emails.length === 0 || emails.some((e) => typeof e !== 'string' || !e.includes('@')))
          return fault(400, 'invalid email');
        const result: Record<string, unknown> = {};
        let any = false;
        for (const asked of emails as string[]) {
          const key = asked.toLowerCase();
          // An address is kept once: the first contact with it.
          const p = this.people.find((one) => one.email.toLowerCase() === key);
          if (p) any = true;
          result[key] = p ? { contact: this.contact(p) } : { error: 'contact not found' };
        }
        return any ? HttpResponse.json({ result }) : fault(404, 'not found');
      }),
      this.on('get', '/v3/marketing/contacts/:id', ({ id }) => {
        const p = this.by(id);
        return p ? HttpResponse.json(this.contact(p)) : new HttpResponse(null, { status: 404 });
      }),
      this.on('delete', '/v3/marketing/contacts', ({ url }) => {
        const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
        if (ids.length === 0) return fault(400, 'ids');
        for (const id of ids) this.remove(id);
        this.jobs.push(ids.join(','));
        return HttpResponse.json({ job_id: `job-${this.jobs.length}` }, { status: 202 });
      }),
    ];
  }
}

export const sendgridCase: Case = {
  id: 'sendgrid',
  definition: sendgrid.definition,
  make: () => new FakeSendgrid(),
  env: { KEY },
  entry: {},
  search: /^\/v3\/marketing\/contacts\/search\/emails$/,
  searchMethod: 'POST',
  single: true,
  write: { method: 'DELETE', path: /^\/v3\/marketing\/contacts$/ },
};
