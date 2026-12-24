/** See whole-messages.mjs. */
export declare const BATCH: number;
export declare function batchesOf(
  all: Buffer,
  started: boolean,
): { groups: Buffer[]; rest: Buffer; started: boolean };
export declare function wholeMessages(handler: object): void;
