// Written by scripts/record-connector-run.mjs from a result file of the contract check.
// Not edited by hand: a run on a test account is the only thing that changes it.
import type { ConnectorRun } from '../connector-runs.js';

export const CONNECTOR_RUNS: Readonly<Partial<Record<string, ConnectorRun>>> = {};
