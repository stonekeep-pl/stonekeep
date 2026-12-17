export type StonekeepErrorCode = 'CONFIG' | 'RULES' | 'DATAMAP' | 'IO' | 'DATABASE' | 'SAFETY';

/** An expected, user-facing error (bad config, missing datamap, ...). */
export class StonekeepError extends Error {
  readonly code: StonekeepErrorCode;

  constructor(code: StonekeepErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StonekeepError';
    this.code = code;
  }
}

/**
 * The connection broke while the database was committing. Nobody knows whether the change was made:
 * it must not be reported as rolled back, and the subject has to be looked up before a new attempt.
 */
export class CommitUnknownError extends StonekeepError {
  constructor(context: string) {
    super(
      'DATABASE',
      `The connection was lost during COMMIT of ${context}; the outcome is unknown`,
    );
    this.name = 'CommitUnknownError';
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
