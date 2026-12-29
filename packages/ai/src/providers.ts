import type Anthropic from '@anthropic-ai/sdk';
import { StonekeepError, loadOptional } from '@stonekeep/core';
import { assertSafeToSend } from './guard.js';
import { ProposalSchema, type Proposal } from './proposal.js';

export interface PromptPayload {
  system: string;
  user: string;
}

/** Something that turns a prompt about schema metadata into a proposal. */
export interface ProposalProvider {
  readonly name: string;
  /** Model the request names, for the send preview. */
  readonly model?: string;
  /** True when the provider works on this machine only and sends nothing. */
  readonly local?: boolean;
  propose(prompt: PromptPayload): Promise<Proposal>;
}

/**
 * Wraps a provider so the privacy guard runs on the exact payload
 * immediately before any network request. Providers that talk to an LLM are
 * only ever handed out wrapped in this.
 */
export class GuardedProvider implements ProposalProvider {
  readonly name: string;
  readonly model?: string;
  readonly local?: boolean;
  private readonly inner: ProposalProvider;

  constructor(inner: ProposalProvider) {
    this.inner = inner;
    this.name = inner.name;
    if (inner.model !== undefined) this.model = inner.model;
    if (inner.local !== undefined) this.local = inner.local;
  }

  async propose(prompt: PromptPayload): Promise<Proposal> {
    assertSafeToSend(prompt); // rejects before the inner provider can open a connection
    return this.inner.propose(prompt);
  }
}

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const DEFAULT_BASE_URL = 'https://api.anthropic.com';
/** The SDK repeats the identical request this many times after a network or server error. */
export const MAX_RETRIES = 2;

/**
 * Address the request goes to, without credentials or query a custom URL may carry. Follows the
 * SDK: ANTHROPIC_BASE_URL wins over the default. A `base_url` in an `ant auth login` profile is
 * resolved inside the SDK at request time and is not visible here.
 */
export function messagesEndpoint(env: Readonly<Record<string, string | undefined>>): string {
  const custom = env.ANTHROPIC_BASE_URL?.trim();
  if (!custom) return `${DEFAULT_BASE_URL}/v1/messages`;
  try {
    const url = new URL(custom);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}/v1/messages`;
  } catch {
    return 'ANTHROPIC_BASE_URL (invalid URL)';
  }
}

export interface AnthropicProviderOptions {
  model?: string;
  apiKey?: string;
  /** Inject fetch (tests). Default: global fetch. */
  fetch?: typeof fetch;
  client?: Anthropic;
}

/** The SDK is an optional package. Call this before telling anybody that something is being sent. */
export const loadAnthropicSdk = () =>
  loadOptional(['@anthropic-ai/sdk'], async () => {
    const [{ default: Client }, { betaZodOutputFormat }] = await Promise.all([
      import('@anthropic-ai/sdk'),
      import('@anthropic-ai/sdk/helpers/beta/zod'),
    ]);
    return { Client, betaZodOutputFormat };
  });

/** Claude via the official SDK with structured outputs (validated against ProposalSchema). */
class AnthropicProposalProvider implements ProposalProvider {
  readonly name: string;
  readonly model: string;
  private readonly options: AnthropicProviderOptions;

  constructor(options: AnthropicProviderOptions) {
    this.model = options.model ?? DEFAULT_MODEL;
    this.name = `anthropic:${this.model}`;
    this.options = options;
  }

  /** Created on the first request, so a preview never reads credentials or builds a client. */
  private createClient(Client: typeof Anthropic): Anthropic {
    const { client, apiKey, fetch } = this.options;
    return (
      client ??
      new Client({
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(fetch !== undefined ? { fetch } : {}),
        maxRetries: MAX_RETRIES,
        // Environment variables could otherwise copy prompts into traces or add trace headers.
        openTelemetry: { traces: false, propagation: false },
      })
    );
  }

  async propose(prompt: PromptPayload): Promise<Proposal> {
    const { Client, betaZodOutputFormat } = await loadAnthropicSdk();
    const response = await this.createClient(Client).beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      // Server-side fallback if a safety classifier declines the request.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: betaZodOutputFormat(ProposalSchema) },
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    });
    if (response.stop_reason === 'refusal') {
      throw new StonekeepError(
        'CONFIG',
        'The model declined to produce a proposal; configure Stonekeep manually or try again',
      );
    }
    if (response.stop_reason === 'max_tokens') {
      throw new StonekeepError(
        'CONFIG',
        'The proposal was cut off (max_tokens); the schema may be too large for one request',
      );
    }
    if (response.parsed_output === null) {
      throw new StonekeepError('CONFIG', 'The model response did not match the proposal schema');
    }
    return response.parsed_output;
  }
}

/** The only way to obtain the Anthropic provider: always behind the privacy guard. */
export function createAnthropicProvider(options: AnthropicProviderOptions = {}): ProposalProvider {
  return new GuardedProvider(new AnthropicProposalProvider(options));
}
