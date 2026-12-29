/**
 * The seam between binding sources (`scopes.ts`, `sources.ts`, `analyse.ts`) and following values to
 * a sink (`propagate.ts`, `sinks.ts`). Internal: `flows/index.ts` exports nothing from here, so the
 * published types never need `typescript`, which is optional.
 *
 * How one file is processed:
 *  1. `analyse.ts` parses it and builds one {@link FileContext};
 *  2. it cuts the file into units: the module itself, and every function that has no function around
 *     it (methods, accessors and constructors included);
 *  3. for each unit it calls `traceUnit(ctx, unit)` from `propagate.ts`, a {@link TraceUnit}.
 *     A module unit must not enter functions: they are units of their own. A function unit walks its
 *     nested functions in place, in a child environment, so closures keep what they can see;
 *  4. it sorts and deduplicates the findings of all units.
 */
import type ts from 'typescript';
import { StonekeepError } from '../errors.js';
import type { Location } from '../types.js';
import type {
  BindingBasis,
  FlowCertainty,
  FlowConfig,
  FlowFinding,
  FlowLimit,
  FlowSource,
  FlowStep,
} from './types.js';

export type TypeScript = typeof ts;

/** A function unit, or the top-level code of a module. */
export type FlowUnit = ts.SourceFile | ts.FunctionLikeDeclaration;

/** One declared name. Compare by identity: a shadowing declaration is another object. */
export interface Binding {
  readonly name: string;
  readonly kind: 'parameter' | 'variable' | 'function' | 'class' | 'enum' | 'import' | 'namespace';
  /** The identifier in the declaration (for a destructured name, the one inside the pattern). */
  readonly identifier: ts.Identifier;
  /** The function or module that holds the declaration. */
  readonly owner: FlowUnit;
  /** `const`, a class, a function or an import. A parameter or `let` can be assigned again. */
  readonly constant: boolean;
}

/** An expression that is an object of a mapped entity, or a list of such objects. */
export interface BoundModel {
  readonly entity: string;
  readonly basis: BindingBasis;
  /** True for `User[]`: reading `.email` on it is not a source, its elements are. */
  readonly list: boolean;
}

/**
 * A personal-data field on its way to a sink. Immutable: each step makes a new value.
 * `certainty` is derived: `followed` only while `limits` is empty. The finding repeats it.
 */
export interface TrackedValue {
  readonly source: FlowSource;
  readonly steps: readonly FlowStep[];
  readonly limits: readonly FlowLimit[];
  readonly certainty: FlowCertainty;
}

/** What is known about the value of a variable or an expression. */
export interface FlowValue {
  /** Field values that this value is or contains, when their place in it is not known. */
  readonly tracked: readonly TrackedValue[];
  /** The value is a whole model object or a list of them, learned by following an alias. */
  readonly model?: BoundModel | undefined;
  /** Own properties of an object literal, when each key is known. */
  readonly members?: ReadonlyMap<string, FlowValue> | undefined;
}

/**
 * Values of the variables of one function. `set` writes to the environment that holds the binding,
 * so an assignment in a closure is visible outside. Joining branches is the job of `propagate.ts`.
 */
export class Environment {
  private readonly values = new Map<Binding, FlowValue>();

  constructor(
    readonly unit: FlowUnit,
    private readonly parent?: Environment,
  ) {}

  /** `crossed`: the value was set in an enclosing function, so its order in time is not known. */
  get(binding: Binding): { value: FlowValue; crossed: boolean } | undefined {
    const own = this.values.get(binding);
    if (own !== undefined) return { value: own, crossed: false };
    const outer = this.parent?.get(binding);
    return outer === undefined ? undefined : { value: outer.value, crossed: true };
  }

  set(binding: Binding, value: FlowValue): void {
    if (!this.values.has(binding) && this.parent?.get(binding) !== undefined)
      this.parent.set(binding, value);
    else this.values.set(binding, value);
  }

  child(unit: FlowUnit): Environment {
    return new Environment(unit, this);
  }

  /** Own values only: enough to copy the state before a branch and to join it afterwards. */
  snapshot(): ReadonlyMap<Binding, FlowValue> {
    return new Map(this.values);
  }

  restore(state: ReadonlyMap<Binding, FlowValue>): void {
    this.values.clear();
    for (const [binding, value] of state) this.values.set(binding, value);
  }
}

/** Everything `propagate.ts` and `sinks.ts` may ask about one file. */
export interface FileContext {
  /** The compiler module, loaded at run time. Never import its values directly. */
  readonly ts: TypeScript;
  /** POSIX path relative to the root. */
  readonly file: string;
  readonly sourceFile: ts.SourceFile;
  readonly config: FlowConfig;

  /**
   * The declaration an identifier in an expression refers to, with block scope, hoisting and
   * shadowing. `undefined` is a global: `console` is the real one only when this is `undefined`.
   */
  resolve(identifier: ts.Identifier): Binding | undefined;

  /**
   * The model an expression is an object of by its declared types alone: an annotated parameter or
   * variable (stays true after reassignment, the type does not change), `x as User`, `this` in an
   * entity class, a typed member such as `this.user`, an element of an annotated list in `for…of`,
   * `users[0]` or a callback of `users.map(...)`. Looks through parentheses, `!`, `satisfies`,
   * `await` and `?.`. Names without a type are not bound here: use `FlowValue.model` for aliases.
   * `x as Order` is an Order for the analysis too: do not carry an alias model through it.
   */
  modelOf(expression: ts.Expression): BoundModel | undefined;

  /** The same for a declaration itself, e.g. a parameter pattern or a `for…of` variable. */
  modelOfDeclaration(
    declaration: ts.ParameterDeclaration | ts.VariableDeclaration,
  ): BoundModel | undefined;

  /**
   * The source for reading property `name` of a model object, at `node`. `undefined`: the field is
   * not personal data in the map, or the model is a list. The name itself is never kept.
   */
  readField(model: BoundModel, name: string, node: ts.Node): FlowSource | undefined;

  /** Every mapped field of the model, ordered by id, for a whole object that reaches a sink. */
  readAll(model: BoundModel, node: ts.Node): readonly FlowSource[];

  /**
   * The name a property key stands for when the syntax alone gives it: `a`, `'a'`, `` `a` ``, `['a']`.
   * `undefined` is a dynamic key. Only for lookups: never put it in a result or an error message.
   */
  staticKey(key: ts.PropertyName | ts.Expression): string | undefined;

  location(node: ts.Node): Location;

  /** Call for each statement or call visited. Throws {@link FlowBudgetError} when time is up. */
  tick(): void;
}

/** Implemented by `propagate.ts` as `export const traceUnit: TraceUnit`. */
export type TraceUnit = (ctx: FileContext, unit: FlowUnit) => FlowFinding[];

/** Internal signal, caught in `analyse.ts`: the file is then listed as incomplete. */
export class FlowBudgetError extends Error {
  constructor() {
    super('The time budget of the flow analysis is used up');
    this.name = 'FlowBudgetError';
  }
}

/**
 * Load the compiler from where Stonekeep is installed, never from a path inside the analysed
 * project: that would run code the project supplies. `load` is a parameter only for the tests.
 */
export async function loadTypeScript(
  load: () => Promise<{ default: unknown }> = () => import('typescript'),
): Promise<TypeScript> {
  let loaded: unknown;
  try {
    loaded = (await load()).default;
  } catch {
    throw new StonekeepError(
      'CONFIG',
      'The "flows" section needs the optional package "typescript", which is not installed next to ' +
        'Stonekeep. Install it (npm install --save-dev typescript) or remove the section',
    );
  }
  // a release without the JavaScript compiler API would fail later with an unclear message
  if (typeof (loaded as Partial<TypeScript> | undefined)?.createSourceFile !== 'function')
    throw new StonekeepError(
      'CONFIG',
      'The installed "typescript" has no compiler API that Stonekeep can use. Install version 5',
    );
  return loaded as TypeScript;
}
