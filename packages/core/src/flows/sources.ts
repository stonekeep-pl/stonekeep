/**
 * Which expressions are objects of a mapped entity, judged by declared types in the syntax tree.
 *
 * The name of a type alone is not enough: `User` may come from a chat library. Without configuration
 * only two origins count: the TypeORM class the data map was read from, and `@prisma/client` for a
 * Prisma model. `flows.models` vouches for a type declared at the top of the file that uses it; for
 * an imported type `flows.modelModules` must also say which module it comes from.
 * An assertion (`x as User`) counts like an annotation: both are a type the author wrote down, and
 * the compiler checks neither against the data. An assertion to another type takes the binding away.
 */
import { posix } from 'node:path';
import type ts from 'typescript';
import { normalizeName } from '../normalize.js';
import { StonekeepError } from '../errors.js';
import { compareStrings } from '../text.js';
import type { DataMap, DataMapField, Location } from '../types.js';
import { PLAIN, type FlowsConfig } from './config.js';
import type { Binding, BoundModel, FileContext, TypeScript } from './internal.js';
import { buildScopes, type TypeDeclaration } from './scopes.js';
import type { BindingBasis, FlowConfig, FlowConfigWarning, FlowSource } from './types.js';

/** Aliases, `extends` and member chains longer than this are not followed. */
const MAX_DEPTH = 12;
const LIST_TYPES = new Set([
  'Array',
  'ReadonlyArray',
  'Set',
  'ReadonlySet',
  'Iterable',
  'AsyncIterable',
]);
const SAME_OBJECT_TYPES = new Set(['Readonly', 'Partial', 'Required', 'NonNullable', 'Awaited']);
/** Methods whose callback receives an element first. `sort` receives two, `reduce` has it second. */
const ELEMENT_FIRST = new Set([
  'map',
  'forEach',
  'filter',
  'find',
  'findLast',
  'findIndex',
  'findLastIndex',
  'some',
  'every',
  'flatMap',
]);
const RETURNS_LIST = new Set(['filter', 'slice', 'sort', 'toSorted', 'reverse', 'toReversed']);
const RETURNS_ELEMENT = new Set(['find', 'findLast', 'at', 'pop', 'shift']);
const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'];
const MODULE_EXTENSION = /(?:\.d)?\.[cm]?[jt]sx?$/;

interface Entity {
  readonly name: string;
  readonly fields: readonly DataMapField[];
  readonly exact: ReadonlyMap<string, DataMapField>;
  /** `firstName` -> column `first_name`. `undefined` marks a name that two columns share. */
  readonly normalized: ReadonlyMap<string, DataMapField | undefined>;
  /** Files of the TypeORM classes: the only declarations that are this entity. */
  readonly classFiles: ReadonlySet<string>;
  readonly prisma: boolean;
}

/** One entry of `flows.modelModules`. */
interface ModuleEntry {
  /** As written in the configuration. */
  readonly text: string;
  readonly path: string;
  /** `!discord.js`: the type of this name from there is another one. */
  readonly excluded: boolean;
}

/** A type that the configuration names. */
interface ConfiguredType {
  readonly entity: Entity;
  /** Files, directories or import specifiers it may come from; without them, only this file. */
  readonly modules: readonly ModuleEntry[] | undefined;
}

export interface ModelIndex {
  readonly entities: ReadonlyMap<string, Entity>;
  /** From `flows.models` and `flows.modelModules`, by type name. */
  readonly configured: ReadonlyMap<string, ConfiguredType>;
  /** Type names that can bind a source. A file that mentions none of them has no source. */
  readonly typeNames: readonly string[];
  /** Type names in the configuration that lead to no entity of the data map. */
  readonly unknownTypes: readonly string[];
}

export function buildModelIndex(map: DataMap, config: FlowsConfig): ModelIndex {
  const grouped = new Map<string, DataMapField[]>();
  for (const field of map.fields) {
    const list = grouped.get(field.entity);
    if (list) list.push(field);
    else grouped.set(field.entity, [field]);
  }
  const entities = new Map<string, Entity>();
  for (const [name, unsorted] of grouped) {
    const fields = unsorted.sort((a, b) => compareStrings(a.id, b.id));
    const exact = new Map<string, DataMapField>();
    const normalized = new Map<string, DataMapField | undefined>();
    for (const field of fields) {
      exact.set(field.field, field);
      // in a class or a Prisma model the field is the property name; elsewhere it is a column name
      if (field.source === 'typeorm' || field.source === 'prisma') continue;
      const key = normalizeName(field.field);
      normalized.set(key, normalized.has(key) ? undefined : field);
    }
    const classes = fields.filter((f) => f.source === 'typeorm');
    entities.set(name, {
      name,
      fields,
      exact,
      normalized,
      classFiles: new Set(classes.map((f) => f.location.file)),
      prisma: fields.some((f) => f.source === 'prisma'),
    });
  }
  const modules = new Map(
    Object.entries(config.modelModules).map(([type, list]) => [type, list.map(moduleEntry)]),
  );
  const entityOf = new Map([
    ...[...modules.keys()].map((type) => [type, type] as const),
    ...Object.entries(config.models),
  ]);
  const configured = new Map<string, ConfiguredType>();
  const unknownTypes: string[] = [];
  for (const [type, entityName] of entityOf) {
    const entity = entities.get(entityName);
    if (entity) configured.set(type, { entity, modules: modules.get(type) });
    else unknownTypes.push(type);
  }
  return {
    entities,
    configured,
    typeNames: [...new Set([...entities.keys(), ...configured.keys()])].sort(compareStrings),
    unknownTypes: unknownTypes.sort(compareStrings),
  };
}

/** `./src/models/` and `src/models/user.ts` as they compare with a path or an import. */
function modulePath(path: string): string {
  return posix.normalize(path.replace(/\\/g, '/')).replace(/\/$/, '').replace(MODULE_EXTENSION, '');
}

function moduleEntry(text: string): ModuleEntry {
  const excluded = text.startsWith('!');
  return { text, path: modulePath(excluded ? text.slice(1) : text), excluded };
}

function entryFor(path: string, modules: readonly ModuleEntry[]): ModuleEntry | undefined {
  const plain = modulePath(path);
  const fits = modules.filter((m) => plain === m.path || plain.startsWith(`${m.path}/`));
  return fits.find((m) => m.excluded) ?? fits[0];
}

/** Compares `flows.modelModules` with the imports and declarations that were met in the files. */
export class ModuleCheck {
  private readonly used = new Set<ModuleEntry>();
  private readonly declaredIn = new Map<string, Set<string>>();
  private readonly unmatched = new Map<string, FlowConfigWarning>();

  match(entry: ModuleEntry): void {
    this.used.add(entry);
  }

  declare(type: string, file: string): void {
    const files = this.declaredIn.get(type) ?? new Set();
    this.declaredIn.set(type, files.add(file));
  }

  /** `module` is what to write into the configuration so that this import is matched. */
  miss(type: string, location: Location, module: string): void {
    // an import can name an address with parameters; that stays out of the report
    const suggestions = PLAIN.test(module) ? [module] : [];
    this.unmatched.set(JSON.stringify([location.file, location.line, type, module]), {
      code: 'import_not_matched',
      type,
      location,
      suggestions,
    });
  }

  /** `everything`: all files were read, so an entry without a match really has none. */
  warnings(models: ModelIndex, everything: boolean): FlowConfigWarning[] {
    const out: FlowConfigWarning[] = [];
    for (const [type, { modules = [] }] of everything ? models.configured : []) {
      const suggestions = [...(this.declaredIn.get(type) ?? [])]
        .filter((file) => entryFor(file, modules) === undefined)
        .sort(compareStrings)
        .slice(0, 3);
      for (const entry of modules)
        if (!this.used.has(entry))
          out.push({ code: 'module_entry_unused', type, entry: entry.text, suggestions });
    }
    const sorted = [...this.unmatched].sort(([a], [b]) => compareStrings(a, b));
    return [...out, ...sorted.map(([, warning]) => warning)];
  }
}

/** Other files of the project, read only to see where an imported class is declared. */
export interface ProjectFiles {
  readonly paths: ReadonlySet<string>;
  /** Parsed file, or `undefined` when it cannot be read or parsed. */
  parse(path: string): ts.SourceFile | undefined;
}

/** Find the file an import points to, by path alone: no package or `tsconfig.json` is consulted. */
export function resolveModule(
  specifier: string,
  fromFile: string,
  paths: Pick<ReadonlySet<string>, 'has'>,
): string | undefined {
  const base = specifier.startsWith('.')
    ? posix.join(posix.dirname(fromFile), specifier)
    : // `src/entities/user.entity`, common with `baseUrl: "."`
      posix.normalize(specifier);
  const stem = base.replace(/\.[cm]?jsx?$/, '');
  return [
    base,
    ...TS_EXTENSIONS.map((ext) => stem + ext),
    ...TS_EXTENSIONS.map((ext) => base + ext),
    ...TS_EXTENSIONS.map((ext) => posix.join(base, `index${ext}`)),
  ].find((path) => paths.has(path));
}

type MemberHolder = ts.ClassLikeDeclaration | ts.InterfaceDeclaration | ts.TypeLiteralNode;

/** The type of an expression, as far as the declarations in this file tell it. */
interface Shape {
  readonly entity?: Entity;
  readonly basis?: BindingBasis;
  /** Where its members are declared. */
  readonly declaration?: MemberHolder;
  /** Type of the elements of a list. */
  readonly element?: Shape;
  /** Type inside a `Promise`. */
  readonly promised?: Shape;
}

export interface FileContextOptions {
  ts: TypeScript;
  file: string;
  sourceFile: ts.SourceFile;
  config: FlowConfig;
  models: ModelIndex;
  project: ProjectFiles;
  /** Where to note which entries of `flows.modelModules` fit. */
  modules?: ModuleCheck | undefined;
  tick: () => void;
}

export function createFileContext(options: FileContextOptions): FileContext {
  const { ts, file, sourceFile, config, models, project } = options;
  const scopes = buildScopes(ts, sourceFile);

  const staticKey = (key: ts.PropertyName | ts.Expression): string | undefined => {
    if (ts.isComputedPropertyName(key)) return staticKey(key.expression);
    if (ts.isPrivateIdentifier(key)) return key.text;
    // a bare identifier is a name in `{ a: … }` and a variable in `x[a]` or `{ [a]: … }`
    if (ts.isIdentifier(key))
      return ts.isElementAccessExpression(key.parent) || ts.isComputedPropertyName(key.parent)
        ? undefined
        : key.text;
    return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
  };

  const isStatic = (node: ts.Node): boolean =>
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) === true;

  // --- types ---------------------------------------------------------------------------------

  /** Follow `export … from` towards the declaration of `name`; true when an accepted file is met. */
  const reaches = (
    path: string,
    name: string,
    accepts: (path: string) => boolean,
    depth = 0,
  ): boolean => {
    if (accepts(path)) return true;
    const other = depth > MAX_DEPTH ? undefined : project.parse(path);
    if (other === undefined) return false;
    const into = (module: ts.Expression, wanted: string): boolean => {
      if (!ts.isStringLiteralLike(module)) return false;
      const next = resolveModule(module.text, path, project.paths);
      return next !== undefined && reaches(next, wanted, accepts, depth + 1);
    };
    for (const statement of other.statements) {
      if (ts.isExportDeclaration(statement) && statement.moduleSpecifier) {
        const clause = statement.exportClause;
        if (clause === undefined) {
          if (into(statement.moduleSpecifier, name)) return true;
        } else if (ts.isNamedExports(clause)) {
          for (const item of clause.elements)
            if (item.name.text === name)
              return into(statement.moduleSpecifier, (item.propertyName ?? item.name).text);
        }
      } else if (ts.isImportDeclaration(statement)) {
        // `import { User } from './user'; export { User };`
        const bindings = statement.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings))
          for (const item of bindings.elements)
            if (item.name.text === name)
              return into(statement.moduleSpecifier, (item.propertyName ?? item.name).text);
      }
    }
    return false;
  };

  /** A type that another module exports as `exported`. `at` is the import. */
  const importedShape = (exported: string, specifier: string, at: ts.Node): Shape | undefined => {
    const target = resolveModule(specifier, file, project.paths);
    const configured = models.configured.get(exported);
    const modules = configured?.modules;
    // a generated client may lie in a directory that is not scanned: then the path alone counts
    const path = specifier.startsWith('.') ? posix.join(posix.dirname(file), specifier) : specifier;
    let entry = modules && entryFor(path, modules);
    if (modules && !entry && target !== undefined)
      reaches(target, exported, (p) => (entry = entryFor(p, modules)) !== undefined);
    if (entry) options.modules?.match(entry);
    if (entry?.excluded) return undefined;

    const entity = models.entities.get(exported);
    if (entity) {
      const client = specifier === '@prisma/client' || specifier.startsWith('@prisma/client/');
      const isEntity =
        (entity.prisma && client) ||
        (target !== undefined && reaches(target, exported, (p) => entity.classFiles.has(p)));
      if (isEntity) return { entity, basis: 'type_annotation' };
    }
    if (configured === undefined) return undefined;
    // Guessing would either report a stranger's `User` or silently miss the right one.
    if (modules === undefined)
      throw new StonekeepError(
        'CONFIG',
        `flows.models.${exported}: ${file} imports a type of this name. Say where the right one ` +
          `comes from: "modelModules": { "${exported}": ["path/to/file.ts"] }`,
      );
    if (entry) return { entity: configured.entity, basis: 'configuration' };
    options.modules?.miss(exported, location(at), target ?? path);
    return undefined;
  };

  /** A type at the top of this file that the configuration names. */
  const isConfiguredHere = ({ modules }: ConfiguredType): boolean => {
    const entry = modules && entryFor(file, modules);
    return entry ? !entry.excluded : !modules?.some((m) => !m.excluded);
  };

  const moduleOf = (declaration: ts.Node): string | undefined => {
    let node = declaration as ts.Node | undefined;
    while (node && !ts.isImportDeclaration(node)) node = node.parent;
    return node && ts.isStringLiteralLike(node.moduleSpecifier)
      ? node.moduleSpecifier.text
      : undefined;
  };

  const declaredShape = (
    name: string,
    declarations: readonly TypeDeclaration[],
    depth: number,
  ): Shape | undefined => {
    const [first] = declarations;
    if (first === undefined || depth > MAX_DEPTH) return undefined;
    if (ts.isTypeParameterDeclaration(first))
      return first.constraint && typeShape(first.constraint, depth + 1);
    if (ts.isImportSpecifier(first) || ts.isImportClause(first)) {
      const from = moduleOf(first);
      const exported = ts.isImportSpecifier(first) ? (first.propertyName ?? first.name).text : name;
      return from === undefined ? undefined : importedShape(exported, from, first);
    }

    let declaration: MemberHolder | undefined;
    let alias: ts.TypeNode | undefined;
    for (const d of declarations) {
      if (ts.isInterfaceDeclaration(d) || ts.isClassLike(d)) declaration ??= d;
      else if (ts.isTypeAliasDeclaration(d)) {
        if (ts.isTypeLiteralNode(d.type)) declaration ??= d.type;
        else alias = d.type;
      }
    }
    const members = declaration && { declaration };
    // a type inside a function or a namespace is a different one that shares the name
    if ((declaration ?? alias) && ts.isSourceFile(first.parent)) {
      const entity = models.entities.get(name);
      if (entity?.classFiles.has(file) && ts.isClassLike(first))
        return { entity, basis: 'type_annotation', ...members };
      const configured = models.configured.get(name);
      if (configured && isConfiguredHere(configured))
        return { entity: configured.entity, basis: 'configuration', ...members };
    }
    if (declaration === undefined) return alias && typeShape(alias, depth + 1);
    // `interface Admin extends User`: an Admin is a User
    for (const base of baseShapes(declaration, depth + 1))
      if (base.entity && base.basis) return { entity: base.entity, basis: base.basis, declaration };
    return { declaration };
  };

  const baseShapes = (declaration: MemberHolder, depth: number): Shape[] => {
    if (depth > MAX_DEPTH || ts.isTypeLiteralNode(declaration)) return [];
    const out: Shape[] = [];
    for (const clause of declaration.heritageClauses ?? []) {
      if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const { expression } of clause.types) {
        if (!ts.isIdentifier(expression)) continue;
        const found = scopes.resolveType(expression.text, declaration.parent);
        const shape = found && declaredShape(expression.text, found, depth);
        if (shape) out.push(shape);
      }
    }
    return out;
  };

  const isNothing = (node: ts.TypeNode): boolean =>
    node.kind === ts.SyntaxKind.UndefinedKeyword ||
    node.kind === ts.SyntaxKind.VoidKeyword ||
    (ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword);

  const typeShape = (node: ts.TypeNode, depth: number): Shape | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    const next = depth + 1;
    if (ts.isParenthesizedTypeNode(node)) return typeShape(node.type, next);
    if (ts.isTypeOperatorNode(node))
      return node.operator === ts.SyntaxKind.ReadonlyKeyword
        ? typeShape(node.type, next)
        : undefined;
    if (ts.isArrayTypeNode(node)) {
      const element = typeShape(node.elementType, next);
      return element && { element };
    }
    if (ts.isTypeLiteralNode(node)) return { declaration: node };
    if (ts.isUnionTypeNode(node))
      // `User | Order`: which one it is is not known here, so neither is claimed
      return agree(node.types.filter((t) => !isNothing(t)).map((t) => typeShape(t, next)));
    if (ts.isIntersectionTypeNode(node))
      return agree(node.types.map((t) => typeShape(t, next)).filter((s) => s?.entity));
    if (ts.isImportTypeNode(node)) {
      const { argument, qualifier } = node;
      return qualifier &&
        ts.isIdentifier(qualifier) &&
        ts.isLiteralTypeNode(argument) &&
        ts.isStringLiteralLike(argument.literal)
        ? importedShape(qualifier.text, argument.literal.text, node)
        : undefined;
    }
    if (!ts.isTypeReferenceNode(node)) return undefined;

    if (ts.isQualifiedName(node.typeName)) {
      // `import * as entities from './entities'` … `entities.User`
      const { left, right } = node.typeName;
      const [space] = (ts.isIdentifier(left) && scopes.resolveType(left.text, node)) || [];
      const from = space && ts.isNamespaceImport(space) ? moduleOf(space) : undefined;
      return from === undefined ? undefined : importedShape(right.text, from, node);
    }
    const name = node.typeName.text;
    const declarations = scopes.resolveType(name, node);
    if (declarations !== undefined) return declaredShape(name, declarations, next);
    // Declared nowhere in this file: a global type. `Event` or `Comment` would be the browser's.
    const configured = models.configured.get(name);
    if (configured && !configured.modules)
      return { entity: configured.entity, basis: 'configuration' };
    const [argument] = node.typeArguments ?? [];
    const inner = argument && typeShape(argument, next);
    if (inner === undefined) return undefined;
    if (LIST_TYPES.has(name)) return { element: inner };
    if (name === 'Promise') return { promised: inner };
    if (name === 'Awaited') return inner.promised ?? inner;
    return SAME_OBJECT_TYPES.has(name) ? inner : undefined;
  };

  /** One shape for several alternatives, when all of them are the same entity. */
  const agree = (shapes: readonly (Shape | undefined)[]): Shape | undefined => {
    const [first, ...rest] = shapes;
    if (first === undefined || rest.length === 0) return first;
    const entity = first.entity ?? first.element?.entity;
    const same = rest.every(
      (s) =>
        (s?.entity ?? s?.element?.entity) === entity &&
        (s?.element === undefined) === (first.element === undefined),
    );
    return same && entity !== undefined ? first : undefined;
  };

  // --- members -------------------------------------------------------------------------------

  const memberShape = (owner: Shape, name: string, depth: number): Shape | undefined => {
    const { declaration } = owner;
    if (declaration === undefined || depth > MAX_DEPTH) return undefined;
    for (const member of declaration.members) {
      if (ts.isConstructorDeclaration(member)) {
        // `constructor(private readonly user: User)` declares a property
        for (const parameter of member.parameters)
          if (
            ts.isParameterPropertyDeclaration(parameter, member) &&
            ts.isIdentifier(parameter.name) &&
            parameter.name.text === name
          )
            return parameter.type && typeShape(parameter.type, depth + 1);
      } else if (
        (ts.isPropertySignature(member) ||
          ts.isPropertyDeclaration(member) ||
          ts.isGetAccessorDeclaration(member)) &&
        !isStatic(member) &&
        staticKey(member.name) === name
      )
        return member.type && typeShape(member.type, depth + 1);
    }
    for (const base of baseShapes(declaration, depth + 1)) {
      const found = memberShape(base, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  };

  /** The class whose instance `this` is, or the type of an explicit `this` parameter. */
  const thisShape = (from: ts.Node, depth: number): Shape | undefined => {
    let node = from.parent as ts.Node | undefined;
    for (; node !== undefined; node = node.parent as ts.Node | undefined) {
      if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
        const [first] = node.parameters;
        return first?.type && ts.isIdentifier(first.name) && first.name.text === 'this'
          ? typeShape(first.type, depth)
          : undefined;
      }
      // also true for a method of an object literal, whose `this` is not a class
      if (ts.isClassElement(node)) {
        const owner = node.parent;
        if (!ts.isClassLike(owner) || isStatic(node) || ts.isClassStaticBlockDeclaration(node))
          return undefined;
        return owner.name ? declaredShape(owner.name.text, [owner], depth) : { declaration: owner };
      }
    }
    return undefined;
  };

  // --- expressions ---------------------------------------------------------------------------

  /**
   * `through`: also look through `const list = users.filter(…)`. Only used to type an element of a
   * list or of a pattern; elsewhere an alias is a step of its own and belongs to `propagate.ts`.
   */
  const shapeOf = (node: ts.Expression, depth: number, through: boolean): Shape | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    const next = depth + 1;
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return shapeOf(node.expression, next, through);
    if (ts.isAwaitExpression(node)) {
      // `const pending = load(); await pending`: the object starts to exist here, so this is no alias
      const { promised } = shapeOf(node.expression, next, true) ?? {};
      return promised ?? shapeOf(node.expression, next, through);
    }
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      const { type } = node;
      const saysNothing =
        type.kind === ts.SyntaxKind.AnyKeyword ||
        type.kind === ts.SyntaxKind.UnknownKeyword ||
        ts.isConstTypeReference(type);
      return saysNothing ? shapeOf(node.expression, next, through) : typeShape(type, next);
    }
    if (ts.isIdentifier(node)) {
      const binding = scopes.resolveValue(node);
      return binding && bindingShape(binding, next, through);
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) return thisShape(node, next);
    if (ts.isPropertyAccessExpression(node)) {
      const owner = shapeOf(node.expression, next, through);
      return owner && memberShape(owner, node.name.text, next);
    }
    if (ts.isElementAccessExpression(node)) {
      const owner = shapeOf(node.expression, next, through);
      if (owner?.element) return owner.element;
      const key = staticKey(node.argumentExpression);
      return owner && key !== undefined ? memberShape(owner, key, next) : undefined;
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (method === 'catch' || method === 'finally') {
        const { promised } = shapeOf(node.expression.expression, next, through) ?? {};
        return promised && { promised };
      }
      if (!RETURNS_LIST.has(method) && !RETURNS_ELEMENT.has(method)) return undefined;
      const owner = shapeOf(node.expression.expression, next, through);
      if (owner?.element === undefined) return undefined;
      return RETURNS_LIST.has(method) ? owner : owner.element;
    }
    if (ts.isConditionalExpression(node))
      return either([node.whenTrue, node.whenFalse], next, through);
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    )
      return either([node.left, node.right], next, through);
    return undefined;
  };

  /** `a ?? b`: the model when every alternative that is not empty is the same one. */
  const either = (
    nodes: readonly ts.Expression[],
    depth: number,
    through: boolean,
  ): Shape | undefined =>
    agree(
      nodes
        .filter(
          (n) =>
            n.kind !== ts.SyntaxKind.NullKeyword &&
            !(ts.isIdentifier(n) && n.text === 'undefined') &&
            !(ts.isArrayLiteralExpression(n) && n.elements.length === 0),
        )
        .map((n) => shapeOf(n, depth, through)),
    );

  const bindingShape = (binding: Binding, depth: number, through: boolean): Shape | undefined => {
    const declaration = binding.identifier.parent;
    if (ts.isParameter(declaration) || ts.isVariableDeclaration(declaration))
      return declarationShape(declaration, depth, through && binding.constant);
    return ts.isBindingElement(declaration) ? elementShape(declaration, depth) : undefined;
  };

  /** `{ user }` or `[first]` inside a pattern: the type of that one part. */
  const elementShape = (element: ts.BindingElement, depth: number): Shape | undefined => {
    if (depth > MAX_DEPTH || element.dotDotDotToken) return undefined;
    const pattern = element.parent;
    const holder = pattern.parent;
    const whole = ts.isBindingElement(holder)
      ? elementShape(holder, depth + 1)
      : declarationShape(holder, depth + 1, true);
    if (whole === undefined || ts.isArrayBindingPattern(pattern)) return whole?.element;
    const key = element.propertyName ?? element.name;
    const name =
      ts.isObjectBindingPattern(key) || ts.isArrayBindingPattern(key) ? undefined : staticKey(key);
    return name === undefined ? undefined : memberShape(whole, name, depth + 1);
  };

  const declarationShape = (
    declaration: ts.ParameterDeclaration | ts.VariableDeclaration,
    depth: number,
    through: boolean,
  ): Shape | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    if (declaration.type) return typeShape(declaration.type, depth + 1);
    if (ts.isParameter(declaration)) return callbackShape(declaration, depth + 1);
    const list = declaration.parent;
    if (ts.isVariableDeclarationList(list) && ts.isForOfStatement(list.parent))
      return shapeOf(list.parent.expression, depth + 1, true)?.element;
    const value = declaration.initializer;
    // `const user = await pending` is the first name of the object, so it is no alias either
    return value && (through || ts.isAwaitExpression(value))
      ? shapeOf(value, depth + 1, through)
      : undefined;
  };

  /** `users.map((u) => …)` with a typed `users`, `promise.then((u) => …)` with a typed promise. */
  const callbackShape = (parameter: ts.ParameterDeclaration, depth: number): Shape | undefined => {
    const fn = parameter.parent;
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return undefined;
    const call = fn.parent;
    if (
      parameter.dotDotDotToken ||
      !ts.isCallExpression(call) ||
      call.arguments[0] !== fn ||
      !ts.isPropertyAccessExpression(call.expression)
    )
      return undefined;
    const method = call.expression.name.text;
    const index = fn.parameters.indexOf(parameter);
    if (method === 'then' && index === 0)
      return shapeOf(call.expression.expression, depth, true)?.promised;
    const isElement =
      (ELEMENT_FIRST.has(method) && index === 0) ||
      ((method === 'sort' || method === 'toSorted') && index < 2) ||
      (method === 'reduce' && index === 1);
    return isElement ? shapeOf(call.expression.expression, depth, true)?.element : undefined;
  };

  // --- what propagate.ts sees ----------------------------------------------------------------

  const toModel = (shape: Shape | undefined): BoundModel | undefined => {
    const object = shape?.element ?? shape;
    return object?.entity && object.basis
      ? { entity: object.entity.name, basis: object.basis, list: shape?.element !== undefined }
      : undefined;
  };

  const location = (node: ts.Node): Location => ({
    file,
    line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
  });

  const toSource = (field: DataMapField, basis: BindingBasis, node: ts.Node): FlowSource => ({
    fieldId: field.id,
    category: field.category,
    basis,
    // in a chain over several lines the read is where the property name stands
    location: location(ts.isPropertyAccessExpression(node) ? node.name : node),
  });

  // Every import and declaration of a configured name is compared, used or not: what is wrong with
  // the configuration must not depend on how far the types of this file could be followed.
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const from = moduleOf(statement);
      const clause = statement.importClause;
      const named = clause?.namedBindings;
      const names = named && ts.isNamedImports(named) ? named.elements : [];
      const exported = names.map((item) => (item.propertyName ?? item.name).text);
      if (clause?.name) exported.push(clause.name.text);
      for (const name of exported)
        if (from !== undefined && models.configured.get(name)?.modules)
          importedShape(name, from, statement);
    } else if (
      (ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      const name = statement.name.text;
      const modules = models.configured.get(name)?.modules;
      const entry = modules && entryFor(file, modules);
      if (modules) options.modules?.declare(name, file);
      if (entry) options.modules?.match(entry);
    }
  }

  return {
    ts,
    file,
    sourceFile,
    config,
    resolve: (identifier) => scopes.resolveValue(identifier),
    modelOf: (expression) => toModel(shapeOf(expression, 0, false)),
    modelOfDeclaration: (declaration) => toModel(declarationShape(declaration, 0, false)),
    readField(model, name, node) {
      const entity = model.list ? undefined : models.entities.get(model.entity);
      const field = entity?.exact.get(name) ?? entity?.normalized.get(normalizeName(name));
      return field && toSource(field, model.basis, node);
    },
    readAll: (model, node) =>
      (models.entities.get(model.entity)?.fields ?? []).map((f) => toSource(f, model.basis, node)),
    staticKey,
    location,
    tick: options.tick,
  };
}
