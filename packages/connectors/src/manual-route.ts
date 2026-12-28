/**
 * What people have to do by hand for one request: the instruction, who does it, until when, and
 * whether it was confirmed. The steps follow from the assessment of a run, so none can be forgotten
 * by not writing it down, and only a confirmation ends one (see `assessRequest`).
 */
import { z } from 'zod';
import type { PluginCapabilities } from './capabilities.js';
import {
  CONFIRMABLE,
  describeNextActionPl,
  nextActionOf,
  type ConnectorCoverage,
  type ManualConfirmation,
  type RequestAssessment,
} from './coverage.js';

const text = z.string().trim().min(1).max(200);
const date = z.string().date();

/** Who does one manual step and until when. Kept in the decisions file of the request. */
export const manualTaskSchema = z
  .object({
    /** `id` of the report. A task never counts for another request. */
    report: text,
    connector: text,
    resource: text,
    /** Role, e.g. `kierownik sklepu`. Not a person's name. */
    assignedTo: text,
    assignedOn: date,
    dueOn: date,
  })
  .strict();
export type ManualTask = z.output<typeof manualTaskSchema>;

export interface ManualStep {
  connector: string;
  resource: string;
  /** `overdue`: assigned, not confirmed, and the day has passed. */
  state: 'unassigned' | 'assigned' | 'overdue' | 'confirmed';
  instructionPl: string[];
  assignedTo?: string;
  assignedOn?: string;
  dueOn?: string;
  confirmation?: ManualConfirmation;
}

export interface ManualRouteOptions {
  reportId: string | undefined;
  /** Type of each connector of the report: it decides the instruction. */
  types: Readonly<Record<string, string>>;
  capabilities: readonly { type: string; capabilities: PluginCapabilities | undefined }[];
  tasks: readonly unknown[];
  today: string;
}

const isManual = (r: ConnectorCoverage): boolean =>
  CONFIRMABLE.has(r.state) && r.approval === undefined;

export function manualRoute(request: RequestAssessment, o: ManualRouteOptions): ManualStep[] {
  const tasks = o.tasks.flatMap((t) => {
    const parsed = manualTaskSchema.safeParse(t);
    return parsed.success && parsed.data.report === o.reportId ? [parsed.data] : [];
  });
  const steps = new Map<string, ManualStep>();
  for (const r of request.resources.filter(isManual)) {
    const key = JSON.stringify([r.connector, r.resource]);
    // Two findings about one resource are settled by one confirmation, so they are one step.
    if (steps.has(key)) continue;
    const declared = o.capabilities
      .find((c) => c.type === o.types[r.connector])
      ?.capabilities?.resources.find((x) => x.resource === r.resource)?.operations.manual?.stepsPl;
    const { confirmation, ...open } = r;
    const action = nextActionOf(open);
    // Whether her row is gone changes what can still be done; only the assessment knows it.
    const person = request.nextActions.find(
      (a) => a.connector === r.connector && a.resource === r.resource && a.cause === r.cause,
    )?.person;
    const task = tasks.find((t) => t.connector === r.connector && t.resource === r.resource);
    steps.set(key, {
      connector: r.connector,
      resource: r.resource,
      state: confirmation
        ? 'confirmed'
        : task === undefined
          ? 'unassigned'
          : task.dueOn < o.today
            ? 'overdue'
            : 'assigned',
      instructionPl:
        declared ??
        (action
          ? [
              describeNextActionPl({
                code: action,
                ...(r.cause ? { cause: r.cause } : {}),
                ...(person ? { person } : {}),
              }),
            ]
          : []),
      ...(task
        ? { assignedTo: task.assignedTo, assignedOn: task.assignedOn, dueOn: task.dueOn }
        : {}),
      ...(confirmation ? { confirmation } : {}),
    });
  }
  return [...steps.values()];
}
