/**
 * Names and their declarations in one file, from the syntax tree alone. Values and types live in
 * separate maps, as in the language: `interface User` and `const User` can stand side by side.
 */
import type ts from 'typescript';
import type { Binding, FlowUnit, TypeScript } from './internal.js';

export type TypeDeclaration =
  | ts.ClassLikeDeclaration
  | ts.InterfaceDeclaration
  | ts.TypeAliasDeclaration
  | ts.EnumDeclaration
  | ts.TypeParameterDeclaration
  | ts.ModuleDeclaration
  | ts.ImportClause
  | ts.ImportSpecifier
  | ts.NamespaceImport
  | ts.ImportEqualsDeclaration;

interface Scope {
  readonly values: Map<string, Binding>;
  /** An interface can be declared in parts, so a name keeps every declaration. */
  readonly types: Map<string, TypeDeclaration[]>;
}

export interface FileScopes {
  resolveValue(identifier: ts.Identifier): Binding | undefined;
  resolveType(name: string, from: ts.Node): readonly TypeDeclaration[] | undefined;
}

export function isFunctionWithBody(
  ts: TypeScript,
  node: ts.Node,
): node is ts.FunctionLikeDeclaration {
  return (
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)) &&
    node.body !== undefined
  );
}

/** Children in source order. */
function childrenOf(ts: TypeScript, node: ts.Node): ts.Node[] {
  const children: ts.Node[] = [];
  ts.forEachChild(node, (child) => {
    children.push(child);
  });
  return children;
}

/**
 * Visit the nodes below `root` in source order; `enter` says whether to go on into a node. With a
 * list instead of recursion: a sum of some thousand terms is a tree as deep as it is long.
 */
export function walk(ts: TypeScript, root: ts.Node, enter: (node: ts.Node) => boolean): void {
  const open = childrenOf(ts, root).reverse();
  for (let node = open.pop(); node !== undefined; node = open.pop())
    if (enter(node)) for (const child of childrenOf(ts, node).reverse()) open.push(child);
}

export function buildScopes(ts: TypeScript, sourceFile: ts.SourceFile): FileScopes {
  const scopes = new Map<ts.Node, Scope>();
  const scopeAt = (node: ts.Node): Scope => {
    let scope = scopes.get(node);
    if (scope === undefined) {
      scope = { values: new Map(), types: new Map() };
      scopes.set(node, scope);
    }
    return scope;
  };

  /** Where the walk is: the scope of `let`, the scope of `var`, and the function around both. */
  interface Place {
    block: ts.Node;
    hoist: ts.Node;
    owner: FlowUnit;
  }

  const declareValue = (
    at: ts.Node,
    identifier: ts.Identifier,
    kind: Binding['kind'],
    owner: FlowUnit,
    constant: boolean,
  ): void => {
    const { values } = scopeAt(at);
    // `var x` twice, or an overload, is one variable: the first declaration stands for it
    if (values.has(identifier.text)) return;
    values.set(identifier.text, { name: identifier.text, kind, identifier, owner, constant });
  };
  const declareType = (at: ts.Node, name: string, declaration: TypeDeclaration): void => {
    const { types } = scopeAt(at);
    const known = types.get(name);
    if (known) known.push(declaration);
    else types.set(name, [declaration]);
  };
  const declarePattern = (
    at: ts.Node,
    name: ts.BindingName,
    kind: Binding['kind'],
    owner: FlowUnit,
    constant: boolean,
  ): void => {
    if (ts.isIdentifier(name)) declareValue(at, name, kind, owner, constant);
    else
      for (const element of name.elements)
        if (ts.isBindingElement(element)) declarePattern(at, element.name, kind, owner, constant);
  };

  const declareImport = (node: ts.ImportDeclaration, place: Place): void => {
    const clause = node.importClause;
    if (clause === undefined) return;
    const add = (identifier: ts.Identifier, declaration: TypeDeclaration): void => {
      declareValue(place.block, identifier, 'import', place.owner, true);
      declareType(place.block, identifier.text, declaration);
    };
    if (clause.name) add(clause.name, clause);
    const named = clause.namedBindings;
    if (named === undefined) return;
    if (ts.isNamespaceImport(named)) add(named.name, named);
    else for (const specifier of named.elements) add(specifier.name, specifier);
  };

  const visitVariables = (list: ts.VariableDeclarationList, place: Place): void => {
    const blockScoped = (list.flags & ts.NodeFlags.BlockScoped) !== 0;
    const constant = (list.flags & ts.NodeFlags.Const) !== 0;
    for (const declaration of list.declarations) {
      let at = blockScoped ? place.block : place.hoist;
      // `var user` next to a parameter `user` is the parameter itself
      const { owner } = place;
      if (
        !blockScoped &&
        ts.isIdentifier(declaration.name) &&
        scopes.get(owner)?.values.get(declaration.name.text)?.kind === 'parameter'
      )
        at = owner;
      declarePattern(at, declaration.name, 'variable', owner, constant);
    }
  };

  /** Nodes still to visit, the next one last: no recursion, for the same reason as in `walk`. */
  const open: { node: ts.Node; place: Place }[] = [];
  const visitChildren = (
    node: ts.Node,
    place: Place,
    special?: { child: ts.Node; place: Place },
  ): void => {
    for (const child of childrenOf(ts, node).reverse())
      open.push({ node: child, place: child === special?.child ? special.place : place });
  };

  const visit = (node: ts.Node, place: Place): void => {
    if (ts.isImportDeclaration(node)) {
      declareImport(node, place);
      return;
    }
    if (ts.isImportEqualsDeclaration(node)) {
      declareValue(place.block, node.name, 'import', place.owner, true);
      declareType(place.block, node.name.text, node);
      return;
    }
    if (ts.isVariableDeclarationList(node)) visitVariables(node, place);

    if (ts.isFunctionDeclaration(node) && node.name)
      declareValue(place.block, node.name, 'function', place.owner, true);
    if (ts.isFunctionLike(node)) {
      // its own name is visible inside a function expression, unless a parameter takes the name
      const parameters = new Set<string>();
      const inner = { ...place, block: node as ts.Node, hoist: node as ts.Node };
      if (isFunctionWithBody(ts, node)) {
        inner.owner = node;
        for (const parameter of node.parameters)
          declarePattern(node, parameter.name, 'parameter', node, false);
        for (const name of scopes.get(node)?.values.keys() ?? []) parameters.add(name);
        if (ts.isFunctionExpression(node) && node.name && !parameters.has(node.name.text))
          declareValue(node, node.name, 'function', node, true);
        if (node.body && ts.isBlock(node.body)) {
          const { body } = node;
          // the body has a scope of its own: a default value of a parameter cannot see into it
          visitChildren(node, inner, {
            child: body,
            place: { ...inner, block: body, hoist: body },
          });
          return;
        }
      }
      visitChildren(node, inner);
      return;
    }

    if (ts.isTypeParameterDeclaration(node)) declareType(place.block, node.name.text, node);
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      declareType(place.block, node.name.text, node);
      visitChildren(node, { ...place, block: node });
      return;
    }
    if (ts.isClassLike(node)) {
      if (node.name) {
        const at = ts.isClassDeclaration(node) ? place.block : node;
        declareValue(at, node.name, 'class', place.owner, true);
        declareType(at, node.name.text, node);
      }
      visitChildren(node, { ...place, block: node });
      return;
    }
    if (ts.isEnumDeclaration(node)) {
      declareValue(place.block, node.name, 'enum', place.owner, true);
      declareType(place.block, node.name.text, node);
    }
    if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name)) {
      declareValue(place.block, node.name, 'namespace', place.owner, true);
      declareType(place.block, node.name.text, node);
    }
    if (ts.isCatchClause(node)) {
      if (node.variableDeclaration)
        declarePattern(node, node.variableDeclaration.name, 'variable', place.owner, false);
      visitChildren(node, { ...place, block: node });
      return;
    }
    if (ts.isModuleBlock(node) || ts.isClassStaticBlockDeclaration(node)) {
      visitChildren(node, { ...place, block: node, hoist: node });
      return;
    }
    if (
      (ts.isBlock(node) && node !== place.block) ||
      ts.isCaseBlock(node) ||
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node)
    ) {
      visitChildren(node, { ...place, block: node });
      return;
    }
    visitChildren(node, place);
  };
  visitChildren(sourceFile, { block: sourceFile, hoist: sourceFile, owner: sourceFile });
  for (let next = open.pop(); next !== undefined; next = open.pop()) visit(next.node, next.place);

  return {
    resolveValue(identifier) {
      const { parent } = identifier;
      const named =
        (ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent)) &&
        parent.name === identifier;
      let node: ts.Node | undefined = named ? parent.parent : parent;
      for (; node !== undefined; node = node.parent as ts.Node | undefined) {
        const found = scopes.get(node)?.values.get(identifier.text);
        if (found !== undefined) return found;
      }
      return undefined;
    },
    resolveType(name, from) {
      for (
        let node: ts.Node | undefined = from;
        node !== undefined;
        node = node.parent as ts.Node | undefined
      ) {
        const found = scopes.get(node)?.types.get(name);
        if (found !== undefined) return found;
      }
      return undefined;
    },
  };
}
