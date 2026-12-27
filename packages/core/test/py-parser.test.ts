import { describe, expect, it } from 'vitest';
import type { PyCall, PyExpr, PyStmt } from '../src/flows/paths/py/ast.js';
import { PySyntaxError } from '../src/flows/paths/py/ast.js';
import { parsePython } from '../src/flows/paths/py/parser.js';

/** The expression of the first statement. */
function expr(code: string): PyExpr {
  const { body, skipped } = parsePython(`${code}\n`);
  expect(skipped).toEqual([]);
  const [st] = body;
  if (st?.kind !== 'expr') throw new Error(`not an expression statement: ${st?.kind}`);
  return st.expr;
}

function only<T extends PyStmt['kind']>(code: string, kind: T): Extract<PyStmt, { kind: T }> {
  const { body, skipped } = parsePython(code);
  expect(skipped).toEqual([]);
  const [st] = body;
  if (st?.kind !== kind) throw new Error(`expected ${kind}, got ${st?.kind}`);
  return st as Extract<PyStmt, { kind: T }>;
}

const slice = (src: string, n: { start: number; end: number }) => src.slice(n.start, n.end);

function thrown(code: string): PySyntaxError {
  try {
    parsePython(code);
  } catch (e) {
    if (e instanceof PySyntaxError) return e;
    throw e;
  }
  throw new Error('did not throw');
}

/** Every kind of statement in a file, blocks included. */
function kinds(body: readonly PyStmt[]): string[] {
  return body.flatMap((s) => {
    const inner: PyStmt[][] = [];
    if ('body' in s) inner.push(s.body);
    if ('orelse' in s) inner.push(s.orelse);
    if (s.kind === 'try') inner.push(...s.handlers.map((h) => h.body), s.finalbody);
    if (s.kind === 'match') inner.push(...s.cases.map((c) => c.body));
    return [s.kind, ...inner.flatMap(kinds)];
  });
}

describe('a Django view as shops write it', () => {
  const src = `# -*- coding: utf-8 -*-
"""Widoki sklepu."""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Optional

from django.http import JsonResponse
from .models import Klient, Zamowienie as Z
from . import uslugi

logger = logging.getLogger(__name__)
KURIER_URL = "https://api.kurier.example/v1"


@dataclass(frozen=True)
class Etykieta:
    odbiorca: str
    telefon: Optional[str] = None
    paczki: list[str] = field(default_factory=list)

    @property
    def opis(self) -> str:
        return f"{self.odbiorca} ({self.telefon or 'brak'})"


@csrf_exempt
@require_http_methods(["POST"])
def zloz_zamowienie(request, *args, sklep_id: int = 1, **kwargs):
    dane = json.loads(request.body)
    klient = Klient.objects.filter(email=dane["email"]).first()
    if klient is None:
        klient = Klient.objects.create(
            email=dane["email"],
            telefon=dane.get("telefon", ""),
        )
    elif not klient.aktywny:
        return JsonResponse({"blad": "konto"}, status=403)
    else:
        logger.info("Klient %s wraca", klient.id)
    pozycje = [p for p in dane["pozycje"] if p["ilosc"] > 0]
    suma = sum(p["cena"] * p["ilosc"] for p in pozycje)
    for i, p in enumerate(pozycje):
        uslugi.zarezerwuj(p["sku"], ilosc=p["ilosc"])
    else:
        pass
    try:
        with transaction.atomic(), open("log.txt", "a") as f:
            z = Z.objects.create(klient=klient, suma=suma)
            f.write(str(z.id))
    except (ValueError, KeyError) as e:
        logger.exception("blad: %s", e)
        raise
    finally:
        del dane["email"], pozycje
    while (n := len(pozycje)) > 10:
        pozycje.pop()
    return JsonResponse({"id": z.id, **kwargs})
`;
  const tree = parsePython(src);

  it('reads every statement', () => {
    expect(tree.skipped).toEqual([]);
    expect(tree.body.map((s) => s.kind)).toEqual([
      'expr',
      'from',
      'import',
      'import',
      'from',
      'from',
      'from',
      'from',
      'from',
      'assign',
      'assign',
      'class',
      'def',
    ]);
  });

  it('keeps the places of nodes', () => {
    const def = tree.body[12];
    if (def?.kind !== 'def') throw new Error('no def');
    expect(def.name).toBe('zloz_zamowienie');
    expect(slice(src, def).startsWith('@csrf_exempt')).toBe(true);
    expect(def.decorators.map((d) => slice(src, d))).toEqual([
      'csrf_exempt',
      'require_http_methods(["POST"])',
    ]);
    expect(def.params.map((p) => [p.name, p.mode])).toEqual([
      ['request', 'pos'],
      ['args', 'star'],
      ['sklep_id', 'kw'],
      ['kwargs', 'dstar'],
    ]);
    const first = def.body[0];
    expect(first && slice(src, first)).toBe('dane = json.loads(request.body)');
    expect(first?.line).toBe(32);
    expect(first?.column).toBe(5);
  });

  it('reads the blocks inside', () => {
    const def = tree.body[12];
    if (def?.kind !== 'def') throw new Error('no def');
    expect(kinds(def.body)).toEqual([
      'assign',
      'assign',
      'if',
      'assign',
      'if',
      'return',
      'expr',
      'assign',
      'assign',
      'for',
      'expr',
      'pass',
      'try',
      'with',
      'assign',
      'expr',
      'expr',
      'raise',
      'del',
      'while',
      'expr',
      'return',
    ]);
  });

  it('reads a class with decorators, annotations and a property', () => {
    const cls = tree.body[11];
    if (cls?.kind !== 'class') throw new Error('no class');
    expect(cls.name).toBe('Etykieta');
    expect(cls.body.map((s) => s.kind)).toEqual(['assign', 'assign', 'assign', 'def']);
    const [a, b] = cls.body;
    expect(a?.kind === 'assign' && a.value).toBe(null);
    expect(b?.kind === 'assign' && b.annotation && slice(src, b.annotation)).toBe('Optional[str]');
  });
});

describe('expressions', () => {
  it('reads an f-string with its expressions', () => {
    const src = `f"Zamowienie {z.numer!r:>10} dla {klient['email']}, {suma:.{prec}f} zl {{bez}}"`;
    const e = expr(src);
    if (e.kind !== 'fstring') throw new Error(e.kind);
    const exprs = e.parts.flatMap((p) => ('expr' in p ? [slice(src, p.expr)] : []));
    expect(exprs).toEqual(['z.numer', "klient['email']", 'suma', 'prec']);
    const texts = e.parts.flatMap((p) => ('lit' in p ? [slice(src, p.lit)] : []));
    expect(texts).toEqual(['Zamowienie ', ' dla ', ', ', ' zl {{bez}}']);
  });

  it('reads the same quotes inside an f-string, a debug form and a nested one', () => {
    const src = `f"{d["a"]} {x=} {f'{y}'} {a if b else c} {x!r} {n == 1} {v:{w}.{p}}"`;
    const e = expr(src);
    if (e.kind !== 'fstring') throw new Error(e.kind);
    const exprs = e.parts.flatMap((p) => ('expr' in p ? [p.expr.kind] : []));
    expect(exprs).toEqual([
      'sub',
      'name',
      'fstring',
      'ifexp',
      'name',
      'compare',
      'name',
      'name',
      'name',
    ]);
  });

  it('joins literals written side by side', () => {
    const src = `("SELECT email, telefon "\n "FROM klienci " r'WHERE id = %s')`;
    const e = expr(src);
    if (e.kind !== 'string') throw new Error(e.kind);
    expect(e.pieces.map((p) => slice(src, p))).toEqual([
      'SELECT email, telefon ',
      'FROM klienci ',
      'WHERE id = %s',
    ]);
    const mixed = expr(`"a" f"{b}" "c"`);
    expect(mixed.kind).toBe('fstring');
  });

  it('reads strings of every kind', () => {
    for (const src of [
      `'''a\n"b"\n'''`,
      `"""x ' y"""`,
      `rb"\\d+"`,
      `Rb'x'`,
      `u"x"`,
      `b'\\x00'`,
      `"a\\"b"`,
      `r"a\\"b"`,
      `''`,
      `""""a" """`,
    ])
      expect(expr(src).kind).toBe('string');
  });

  it('reads comprehensions of every kind', () => {
    const forms = [
      '[x.email for x in klienci if x.zgoda]',
      '{x.id for x in klienci}',
      '{k: v for k, v in dane.items() if v is not None}',
      '(x async for x in strumien())',
      '[a + b for a in xs for b in ys if a if b]',
    ].map((src) => {
      const e = expr(src);
      return e.kind === 'comp' ? e.form : e.kind;
    });
    expect(forms).toEqual(['list', 'set', 'dict', 'gen', 'list']);
    const call = expr('sum(p.cena for p in pozycje)') as PyCall;
    expect(call.args[0]?.value.kind).toBe('comp');
  });

  it('reads the arguments of a call', () => {
    const src = 'wyslij(url, *reszta, json={"a": 1}, timeout=5, **opcje)';
    const e = expr(src) as PyCall;
    expect(e.args.map((a) => [a.name, a.star, slice(src, a)])).toEqual([
      [undefined, undefined, 'url'],
      [undefined, 1, '*reszta'],
      ['json', undefined, 'json={"a": 1}'],
      ['timeout', undefined, 'timeout=5'],
      [undefined, 2, '**opcje'],
    ]);
  });

  it('gives operators their order', () => {
    const e = expr('a or b and not c == d + e * -f ** g');
    expect(e.kind).toBe('bool');
    if (e.kind !== 'bool') return;
    const and = e.values[1];
    expect(and?.kind).toBe('bool');
    const not = and?.kind === 'bool' ? and.values[1] : undefined;
    expect(not?.kind).toBe('unary');
    const cmp = not?.kind === 'unary' ? not.expr : undefined;
    expect(cmp?.kind === 'compare' && cmp.ops).toEqual(['==']);
    const chained = expr('0 < x <= 10 is not None not in y');
    expect(chained.kind === 'compare' && chained.ops).toEqual(['<', '<=', 'is not', 'not in']);
  });

  it('reads slices, tuples, sets, lambdas, a walrus, await and a conditional', () => {
    const got = [
      'telefon[-3:]',
      'a[1:2, ::3]',
      'a[i]',
      '(1,)',
      '()',
      '{1, 2}',
      '{}',
      '{**a, "b": 1}',
      'lambda x, *y, z=1, **k: x',
      '(n := 10)',
      'await klient.post(url)',
      'a if b else c',
      '[*a, b]',
      '...',
      '1_000.5e-3j',
      '0xFF',
      'x @ y',
      'a.b.c[d](e).f',
    ].map((src) => expr(src).kind);
    expect(got).toEqual([
      'sub',
      'sub',
      'sub',
      'tuple',
      'tuple',
      'set',
      'dict',
      'dict',
      'lambda',
      'named',
      'await',
      'ifexp',
      'list',
      'const',
      'number',
      'number',
      'binary',
      'attr',
    ]);
  });
});

describe('statements', () => {
  it('reads assignments of every kind', () => {
    const a = only('a = b = c, d\n', 'assign');
    expect(a.targets.length).toBe(2);
    expect(a.value?.kind).toBe('tuple');
    const u = only('imie, (ulica, *reszta) = wiersz\n', 'assign');
    expect(u.targets[0]?.kind).toBe('tuple');
    const aug = only('suma //= 2\n', 'augassign');
    expect(aug.op).toBe('//');
    const ann = only('klient: "Klient" = znajdz(1)\n', 'assign');
    expect(ann.annotation?.kind).toBe('string');
    expect(only('x: int\n', 'assign').value).toBe(null);
    expect(only('x = yield y\n', 'assign').value?.kind).toBe('yield');
  });

  it('reads imports', () => {
    expect(only('import os.path as p, sys\n', 'import').names).toEqual([
      { module: 'os.path', alias: 'p' },
      { module: 'sys', alias: null },
    ]);
    const f = only('from ...pakiet.modul import (a as b,\n  c,\n)\n', 'from');
    expect([f.level, f.module, f.names]).toEqual([
      3,
      'pakiet.modul',
      [
        { name: 'a', alias: 'b' },
        { name: 'c', alias: null },
      ],
    ]);
    expect(only('from . import x\n', 'from').module).toBe('');
    expect(only('from a import *\n', 'from').names).toBe('*');
  });

  it('reads async code', () => {
    const src = `async def pobierz(url: str) -> dict:
    async with httpx.AsyncClient() as klient:
        async for kawalek in klient.stream("GET", url):
            yield kawalek
    return await klient.get(url)
`;
    const def = only(src, 'def');
    expect(def.isAsync).toBe(true);
    expect(kinds(def.body)).toEqual(['with', 'for', 'expr', 'return']);
    expect(def.returns && slice(src, def.returns)).toBe('dict');
  });

  it('reads match with patterns of every kind', () => {
    const src = `match zdarzenie:
    case {"typ": "zamowienie", "klient": {"email": email}, **reszta}:
        wyslij(email)
    case Platnosc(kwota=k, status="ok") | Zwrot(k):
        zapisz(k)
    case [pierwszy, *inne] if pierwszy:
        pass
    case (a, b) as para:
        pass
    case Stan.NOWY | -1 | "x" | None:
        pass
    case str() | int():
        pass
    case _:
        pass
`;
    const m = only(src, 'match');
    expect(m.cases.map((c) => c.pattern.kind)).toEqual([
      'map',
      'or',
      'seq',
      'as',
      'or',
      'or',
      'wild',
    ]);
    expect(m.cases[2]?.guard?.kind).toBe('name');
  });

  it('takes match and type as plain names where they are names', () => {
    const { body, skipped } = parsePython(
      'match = re.match(wzor, tekst)\nmatch(x)\ntype = 1\nprint(type(x), match.group(1))\ncase = 2\n',
    );
    expect(skipped).toEqual([]);
    expect(body.map((s) => s.kind)).toEqual(['assign', 'expr', 'assign', 'expr', 'assign']);
  });

  it('reads newer grammar: type parameters, a type alias, except*, grouped with', () => {
    const src = `type Para[T] = tuple[T, T]
def pierwszy[T](xs: list[T], /, *, klucz=None) -> T:
    return xs[0]
class Pudelko[T](Baza, metaclass=Meta):
    pass
try:
    pass
except* ValueError as grupa:
    pass
with (open(a) as f, open(b) as g):
    pass
with (yield_from_this()), b as c:
    pass
`;
    const { body, skipped } = parsePython(src);
    expect(skipped).toEqual([]);
    expect(body.map((s) => s.kind)).toEqual(['pass', 'def', 'class', 'try', 'with', 'with']);
  });

  it('reads one-line blocks, semicolons, line joins and comments', () => {
    const src = `if a: b(); c()
else: d()
x = 1 + \\
    2  # komentarz
lista = [
    1,  # jeden
    2,
]
class A: pass
def f(): return 1
`;
    const { body, skipped } = parsePython(src);
    expect(skipped).toEqual([]);
    expect(body.map((s) => s.kind)).toEqual(['if', 'assign', 'assign', 'class', 'def']);
  });

  it('reads tabs, a file without a last newline, CRLF and a byte order mark', () => {
    expect(parsePython('if a:\n\tb()\n\tc()').body.length).toBe(1);
    expect(parsePython('\uFEFFif a:\r\n    b()\r\n\r\nc()\r\n').body.map((s) => s.kind)).toEqual([
      'if',
      'expr',
    ]);
    expect(parsePython('').body).toEqual([]);
    expect(parsePython('# tylko komentarz\n').body).toEqual([]);
  });

  it('reads names in Polish letters', () => {
    const a = only('zażółć = "gęślą jaźń"\n', 'assign');
    expect(a.targets[0]?.kind === 'name' && a.targets[0].name).toBe('zażółć');
  });
});

describe('what is not understood', () => {
  it('names a statement of Python 2 and reads on', () => {
    const { body, skipped } = parsePython(
      'import os\nprint "stare"\nexec kod in zakres\nx = 1\nif x:\n    print x\n    y = 2\n',
    );
    expect(body.map((s) => s.kind)).toEqual([
      'import',
      'unknown_stmt',
      'unknown_stmt',
      'assign',
      'if',
    ]);
    expect(skipped.map((s) => s.line)).toEqual([2, 3, 6]);
  });

  it('loses the block of a compound statement it does not understand', () => {
    const { body } = parsePython('while x <> :\n    a()\n    b()\nc()\n');
    expect(body.map((s) => s.kind)).toEqual(['unknown_stmt', 'expr']);
  });

  it('gives up a file that is mostly not understood', () => {
    const e = thrown('print "a"\nprint "b"\nprint "c"\nprint "d"\nx = 1\n');
    expect(e.reason).toBe('not_understood');
    expect(e.line).toBe(1);
  });

  it('gives up a broken file with a fixed reason and no text of it', () => {
    const cases: [string, string][] = [
      ['x = "bez końca\n', 'unterminated_string'],
      ['x = """bez końca\n', 'unterminated_string'],
      ['x = f"{a\n', 'unterminated_string'],
      ['x = (1, 2\n', 'unterminated_bracket'],
      ['x = 1)\n', 'unbalanced_bracket'],
      ['if a:\n        b()\n    c()\n', 'indentation'],
      ['x = a ? b : c\n', 'unexpected_character'],
      ['x = $y\n', 'unexpected_character'],
    ];
    for (const [code, reason] of cases) {
      const e = thrown(code);
      expect(e.reason, code).toBe(reason);
      expect(e.message).not.toContain('bez końca');
    }
  });

  it('says too deep and does not overflow the stack', () => {
    expect(thrown(`x = ${'('.repeat(450)}1${')'.repeat(450)}\n`).reason).toBe('too_deep');
    expect(thrown(`x = ${'['.repeat(350)}1${']'.repeat(350)}\n`).reason).toBe('too_deep');
    expect(thrown(`x = ${'not '.repeat(400)}a\n`).reason).toBe('too_deep');
    expect(thrown(`x = ${'-'.repeat(400)}a\n`).reason).toBe('too_deep');
    let nested = '';
    for (let i = 0; i < 250; i++) nested += `${' '.repeat(i)}if a:\n`;
    nested += `${' '.repeat(250)}pass\n`;
    expect(thrown(nested).reason).toBe('too_deep');
  });

  it('reads a long flat file in time that grows with its length', () => {
    const line = 'klient = {"email": dane["email"], "telefon": f"{kier}{numer}"}\n';
    const started = performance.now();
    const { body } = parsePython(line.repeat(20_000));
    expect(body.length).toBe(20_000);
    expect(performance.now() - started).toBeLessThan(5000);
    // a long chain of operators is a loop and no recursion
    expect(parsePython(`x = ${'a + '.repeat(50_000)}a\n`).body.length).toBe(1);
    expect(parsePython(`x = a${'.b'.repeat(50_000)}\n`).body.length).toBe(1);
  });
});
