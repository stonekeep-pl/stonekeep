import { describe, expect, it } from 'vitest';
import type {
  PhpArg,
  PhpBinary,
  PhpCall,
  PhpClass,
  PhpExpr,
  PhpIf,
  PhpMethodCall,
  PhpStmt,
} from '../src/flows/paths/php/ast.js';
import { PhpSyntaxError } from '../src/flows/paths/php/ast.js';
import { parsePhp } from '../src/flows/paths/php/parser.js';

const parse = (code: string) => parsePhp(`<?php\n${code}\n`);

/** The expression of the first statement. */
function expr(code: string): PhpExpr {
  const st = parsePhp(`<?php ${code};`).body[0];
  if (st?.kind !== 'expr') throw new Error(`not an expression statement: ${st?.kind}`);
  return st.expr;
}

/** Source text of a node. */
const slice = (src: string, n: { start: number; end: number }) => src.slice(n.start, n.end);

function only<T extends PhpStmt['kind']>(code: string, kind: T): Extract<PhpStmt, { kind: T }> {
  const st = parse(code).body[0];
  if (st?.kind !== kind) throw new Error(`expected ${kind}, got ${st?.kind}`);
  return st as Extract<PhpStmt, { kind: T }>;
}

function thrown(code: string): PhpSyntaxError {
  try {
    parsePhp(code);
  } catch (e) {
    if (e instanceof PhpSyntaxError) return e;
    throw e;
  }
  throw new Error('did not throw');
}

describe('WooCommerce plugin style', () => {
  const src = `<?php
/**
 * Plugin Name: Demo
 */
namespace Demo\\Shop;

use WC_Order;
use function Demo\\helper as h;

defined('ABSPATH') || exit;

add_action('woocommerce_new_order', 'demo_on_order');
add_action('woocommerce_thankyou', [$this, 'on_thankyou'], 10, 1);
add_filter('the_title', function ($title) use ($prefix) { return $prefix . $title; });

function demo_on_order($order_id) {
    $order = wc_get_order($order_id);
    $phone = $order->get_billing_phone();
    $logger = wc_get_logger();
    $logger->info('phone ' . $phone, ['source' => 'demo']);
    $response = wp_remote_post($url, ['body' => wp_json_encode(['phone' => $phone, 'mail' => $order->get_billing_email()])]);
    $ch = curl_init('https://api.example.com/v1/hook');
    curl_setopt($ch, CURLOPT_POSTFIELDS, $phone);
}
`;
  const file = parsePhp(src);

  it('parses namespace, use, calls and the function body', () => {
    expect(file.skipped).toEqual([]);
    const ns = file.body[0];
    expect(ns?.kind).toBe('namespace');
    if (ns?.kind !== 'namespace') return;
    expect(ns.name).toBe('Demo\\Shop');
    const kinds = ns.body.map((s) => s.kind);
    expect(kinds).toEqual(['use', 'use', 'expr', 'expr', 'expr', 'expr', 'function']);
  });

  it('reads add_action with a string callback and an array callback', () => {
    const ns = file.body[0];
    if (ns?.kind !== 'namespace') throw new Error('ns');
    const a = ns.body[3];
    if (a?.kind !== 'expr' || a.expr.kind !== 'call') throw new Error('call');
    expect(a.expr.callee).toMatchObject({ kind: 'name', name: 'add_action' });
    expect(a.expr.args[1]?.value).toMatchObject({ kind: 'string', value: 'demo_on_order' });
    const b = ns.body[4];
    if (b?.kind !== 'expr' || b.expr.kind !== 'call') throw new Error('call');
    const cb = b.expr.args[1]?.value;
    expect(cb?.kind).toBe('array');
    if (cb?.kind === 'array') {
      expect(cb.items[0]?.value).toMatchObject({ kind: 'variable', name: 'this' });
      expect(cb.items[1]?.value).toMatchObject({ kind: 'string', value: 'on_thankyou' });
    }
  });

  it('reads the closure with use', () => {
    const ns = file.body[0];
    if (ns?.kind !== 'namespace') throw new Error('ns');
    const c = ns.body[5];
    if (c?.kind !== 'expr' || c.expr.kind !== 'call') throw new Error('call');
    const closure = c.expr.args[1]?.value;
    expect(closure).toMatchObject({ kind: 'closure', arrow: false });
    if (closure?.kind === 'closure') {
      expect(closure.uses).toEqual([{ name: 'prefix', byRef: false }]);
      expect(closure.params[0]?.name).toBe('title');
    }
  });

  it('reads method calls, wp_remote_post and curl_setopt', () => {
    const ns = file.body[0];
    if (ns?.kind !== 'namespace') throw new Error('ns');
    const fn = ns.body[6];
    if (fn?.kind !== 'function') throw new Error('fn');
    expect(fn.name).toBe('demo_on_order');
    const phoneAssign = fn.body[1];
    if (phoneAssign?.kind !== 'expr' || phoneAssign.expr.kind !== 'assign')
      throw new Error('assign');
    expect(phoneAssign.expr.value).toMatchObject({
      kind: 'method_call',
      name: 'get_billing_phone',
      nullsafe: false,
    });
    const info = fn.body[3];
    if (info?.kind !== 'expr' || info.expr.kind !== 'method_call') throw new Error('info');
    expect(info.expr.name).toBe('info');
    expect(info.expr.args[0]?.value).toMatchObject({ kind: 'binary', op: '.' });
    const post = fn.body[4];
    if (post?.kind !== 'expr' || post.expr.kind !== 'assign') throw new Error('post');
    const call = post.expr.value as PhpCall;
    expect(call.callee).toMatchObject({ name: 'wp_remote_post' });
    const arr = call.args[1]?.value;
    if (arr?.kind !== 'array') throw new Error('arr');
    expect(arr.items[0]?.key).toMatchObject({ kind: 'string', value: 'body' });
    expect(arr.items[0]?.value).toMatchObject({ kind: 'call' });
    const curl = fn.body[5];
    if (curl?.kind !== 'expr' || curl.expr.kind !== 'assign') throw new Error('curl');
    const init = curl.expr.value as PhpCall;
    expect(init.args[0]?.value).toMatchObject({ kind: 'string', host: 'api.example.com' });
    expect(init.args[0]?.value).not.toHaveProperty('value', expect.anything());
    const setopt = fn.body[6];
    if (setopt?.kind !== 'expr' || setopt.expr.kind !== 'call') throw new Error('setopt');
    expect(setopt.expr.args[1]?.value).toMatchObject({ kind: 'const', name: 'CURLOPT_POSTFIELDS' });
  });
});

describe('PrestaShop module style', () => {
  const src = `<?php
if (!defined('_PS_VERSION_')) { exit; }

class Foo extends Module implements Bar, \\Baz\\Qux
{
    const VERSION = '1.0';
    public $name = 'foo';
    protected static ?int $count = 0;

    public function __construct(private readonly string $key, public ?Logger $log = null, int|string ...$rest)
    {
        parent::__construct();
    }

    public function hookActionValidateOrder($params)
    {
        $address = new Address($params['order']->id_address_delivery);
        PrestaShopLogger::addLog('x' . $address->phone, 1);
    }

    abstract protected function nothing(): void;
}
`;
  const file = parsePhp(src);
  const cls = file.body.find((s): s is PhpClass => s.kind === 'class');

  it('reads the class, members and promotion', () => {
    expect(file.skipped).toEqual([]);
    expect(cls?.name).toBe('Foo');
    expect(cls?.extends).toEqual(['Module']);
    expect(cls?.implements).toEqual(['Bar', 'Baz\\Qux']);
    const names = cls?.members.map((m) => `${m.member}:${m.name}`);
    expect(names).toEqual([
      'const:VERSION',
      'property:name',
      'property:count',
      'method:__construct',
      'method:hookActionValidateOrder',
      'method:nothing',
    ]);
    const ctor = cls?.members.find((m) => m.name === '__construct');
    expect(ctor?.params?.map((p) => [p.name, p.promoted, p.type, p.variadic])).toEqual([
      ['key', 'private', 'string', false],
      ['log', 'public', 'Logger', false],
      ['rest', undefined, 'int|string', true],
    ]);
    const count = cls?.members.find((m) => m.name === 'count');
    expect(count).toMatchObject({ isStatic: true, type: 'int', visibility: 'protected' });
    expect(cls?.members.find((m) => m.name === 'nothing')).toMatchObject({
      body: null,
      isAbstract: true,
    });
  });

  it('reads the hook body', () => {
    const hook = cls?.members.find((m) => m.name === 'hookActionValidateOrder');
    const [a, b] = hook?.body ?? [];
    if (a?.kind !== 'expr' || a.expr.kind !== 'assign') throw new Error('assign');
    expect(a.expr.value).toMatchObject({ kind: 'new', class: { kind: 'name', name: 'Address' } });
    const nw = a.expr.value;
    if (nw.kind !== 'new') throw new Error('new');
    expect(nw.args[0]?.value).toMatchObject({ kind: 'property', name: 'id_address_delivery' });
    if (b?.kind !== 'expr' || b.expr.kind !== 'static_call') throw new Error('static');
    expect(b.expr.class).toMatchObject({ name: 'PrestaShopLogger' });
    expect(b.expr.name).toBe('addLog');
    expect(b.expr.args[0]?.value).toMatchObject({ kind: 'binary', op: '.' });
  });
});

describe('API clients', () => {
  it('reads the OpenAI chain with an interpolated message', () => {
    const code = String.raw`OpenAI::client($key)->chat()->create(['model' => 'x', 'messages' => [['role' => 'user', 'content' => "Tel: {$phone}"]]]);`;
    const e = expr(code.slice(0, -1));
    if (e.kind !== 'method_call') throw new Error('mc');
    expect(e.name).toBe('create');
    const chat = e.object as PhpMethodCall;
    expect(chat.name).toBe('chat');
    const client = chat.object;
    expect(client).toMatchObject({
      kind: 'static_call',
      name: 'client',
      class: { name: 'OpenAI' },
    });
    const arr = e.args[0]?.value;
    if (arr?.kind !== 'array') throw new Error('arr');
    const messages = arr.items[1]?.value;
    if (messages?.kind !== 'array') throw new Error('messages');
    const first = messages.items[0]?.value;
    if (first?.kind !== 'array') throw new Error('first');
    const content = first.items[1]?.value;
    if (content?.kind !== 'interpolated') throw new Error('interp');
    expect(content.parts).toHaveLength(1);
    expect(content.parts[0]).toMatchObject({ kind: 'variable', name: 'phone' });
    expect(slice(`<?php ${code}`, content.parts[0] as { start: number; end: number })).toBe(
      '$phone',
    );
  });

  it('reads Guzzle', () => {
    const e = expr(
      `$client->request('POST', 'https://Hooks.Example.COM:8443/path?x=1', ['json' => ['email' => $email], 'headers' => ['X-A' => 'b']])`,
    );
    if (e.kind !== 'method_call') throw new Error('mc');
    expect(e.args[1]?.value).toMatchObject({ kind: 'string', host: 'hooks.example.com' });
    expect(e.args[2]?.value.kind).toBe('array');
  });

  it('keeps the host of an interpolated URL only when the prefix has it whole', () => {
    expect(expr('"https://api.example.com/v1/{$id}"')).toMatchObject({
      kind: 'interpolated',
      host: 'api.example.com',
    });
    expect(expr('"https://{$host}/v1"')).toMatchObject({ kind: 'interpolated', host: undefined });
    expect(expr('"https://api.exa{$x}.com/v1"')).toMatchObject({
      kind: 'interpolated',
      host: undefined,
    });
    expect(expr('"http://localhost:{$port}/x"')).toMatchObject({
      kind: 'interpolated',
      host: 'localhost',
    });
  });
});

describe('strings', () => {
  it('keeps value only for identifier-like text', () => {
    expect(expr("'billing_phone'")).toMatchObject({ value: 'billing_phone' });
    expect(expr("'a-b.c:d/e'")).toMatchObject({ value: 'a-b.c:d/e' });
    expect(expr("'two words'").kind).toBe('string');
    expect(expr("'two words'")).toMatchObject({ value: undefined });
    expect(expr("'1abc'")).toMatchObject({ value: undefined });
    expect(expr("'a//b'")).toMatchObject({ value: undefined });
    expect(expr("'http://example.com/x'")).toMatchObject({ value: undefined, host: 'example.com' });
    expect(expr(`'${'a'.repeat(81)}'`)).toMatchObject({ value: undefined });
    expect(expr(`'${'a'.repeat(80)}'`)).toMatchObject({ value: 'a'.repeat(80) });
  });

  it('decodes escapes before looking at the value', () => {
    expect(expr(String.raw`'it\'s'`)).toMatchObject({ value: undefined });
    expect(expr(String.raw`"a\x62c"`)).toMatchObject({ value: 'abc' });
    expect(expr(String.raw`"\u{61}bc"`)).toMatchObject({ value: 'abc' });
    expect(expr(String.raw`'a\\b'`)).toMatchObject({ value: undefined });
  });

  it('flags mask-like strings', () => {
    expect(expr("'***'")).toMatchObject({ maskLike: true });
    expect(expr("'xxx xxx'")).toMatchObject({ maskLike: true });
    expect(expr("'XX-XX'").kind).toBe('string');
    expect(expr("'XX-XX'")).toMatchObject({ maskLike: undefined });
    expect(expr("''")).toMatchObject({ maskLike: undefined });
    expect(expr("'•••'")).toMatchObject({ maskLike: true });
  });

  it('reads simple interpolation forms', () => {
    const e = expr('"a $v b $o->p c $arr[key] d $arr[0] e $arr[$i] f {$x->y()} g ${name}"');
    if (e.kind !== 'interpolated') throw new Error('interp');
    expect(e.parts.map((p) => p.kind)).toEqual([
      'variable',
      'property',
      'index',
      'index',
      'index',
      'method_call',
      'variable',
    ]);
    expect(e.partSpans).toHaveLength(e.parts.length);
    const src = '"a $v b $o->p c $arr[key] d $arr[0] e $arr[$i] f {$x->y()} g ${name}"';
    const spans = (e.partSpans ?? []).map((s) => src.slice(s.start - 6, s.end - 6));
    expect(spans).toEqual([
      '$v',
      '$o->p',
      '$arr[key]',
      '$arr[0]',
      '$arr[$i]',
      '{$x->y()}',
      '${name}',
    ]);
    const idx = e.parts[2];
    if (idx?.kind !== 'index') throw new Error('idx');
    expect(idx.index).toMatchObject({ kind: 'string', value: 'key' });
  });

  it('reads heredoc with interpolation and nowdoc', () => {
    const src = `<?php
$x = <<<EOT
  Name: $name
  Phone: {$order->get_billing_phone()}
  EOT;
$y = <<<'RAW'
 no $interp {$here}
RAW;
$z = <<<"Q"
plain
Q;
`;
    const f = parsePhp(src);
    expect(f.skipped).toEqual([]);
    const [a, b, c] = f.body;
    if (a?.kind !== 'expr' || a.expr.kind !== 'assign') throw new Error('a');
    const h = a.expr.value;
    if (h.kind !== 'interpolated') throw new Error('h');
    expect(h.parts.map((p) => p.kind)).toEqual(['variable', 'method_call']);
    expect(src.slice(h.start, h.end).startsWith('<<<EOT')).toBe(true);
    expect(src.slice(h.end - 3, h.end)).toBe('EOT');
    expect((h.partSpans ?? []).map((s) => src.slice(s.start, s.end))).toEqual([
      '$name',
      '{$order->get_billing_phone()}',
    ]);
    if (b?.kind !== 'expr' || b.expr.kind !== 'assign') throw new Error('b');
    expect(b.expr.value.kind).toBe('string');
    if (c?.kind !== 'expr' || c.expr.kind !== 'assign') throw new Error('c');
    expect(c.expr.value).toMatchObject({ kind: 'string', value: 'plain' });
  });

  it('closes a heredoc with PHP 7.3 flexible marker followed by code', () => {
    const f = parsePhp(`<?php\nfoo(<<<TXT\n    a\n      b\n    TXT, 2);\nbar();\n`);
    expect(f.skipped).toEqual([]);
    expect(f.body).toHaveLength(2);
    const call = (f.body[0] as { expr: PhpCall }).expr;
    expect(call.args).toHaveLength(2);
    expect(call.args[0]?.value).toMatchObject({ kind: 'string', value: undefined });
  });
});

describe('syntax coverage', () => {
  it('reads alternative syntax', () => {
    const f = parsePhp(`<?php if ($a): ?>
<p>x</p>
<?php elseif ($b): ?>
y
<?php else: ?>
z
<?php endif; ?>
<?php foreach ($rows as $k => $row): echo $row; endforeach;
while ($i < 3): $i++; endwhile;
for ($i = 0; $i < 3; $i++): echo $i; endfor;
switch ($x): case 1: echo 'a'; break; default: echo 'b'; endswitch;
`);
    expect(f.skipped).toEqual([]);
    const first = f.body[0] as PhpIf;
    expect(first.kind).toBe('if');
    expect(first.then.some((s) => s.kind === 'inline_html')).toBe(true);
    const nested = first.else?.[0] as PhpIf;
    expect(nested.kind).toBe('if');
    expect(nested.else).not.toBeNull();
    const kinds = f.body.map((s) => s.kind);
    expect(kinds).toContain('foreach');
    expect(kinds).toContain('while');
    expect(kinds).toContain('for');
    expect(kinds).toContain('switch');
  });

  it('reads <?= as echo', () => {
    const f = parsePhp('<p><?= $name ?></p>');
    expect(f.body.map((s) => s.kind)).toEqual(['inline_html', 'echo', 'inline_html']);
  });

  it('reads match, enum, attributes and named arguments', () => {
    const f = parsePhp(`<?php
#[Attribute(Attribute::TARGET_CLASS, flags: [1, 2])]
enum Status: string implements HasLabel {
    #[Deprecated]
    case Active = 'active';
    case Gone = 'gone';
    const DEFAULT = self::Active;
    public function label(): string { return match($this) { self::Active, self::Gone => 'x', default => 'y' }; }
}
$r = foo(a: 1, b: $x, ...$rest);
$f = strlen(...);
$m = $obj->method(...);
$s = Foo::bar(...);
`);
    expect(f.skipped).toEqual([]);
    const en = f.body[0] as PhpClass;
    expect(en).toMatchObject({
      kind: 'class',
      classKind: 'enum',
      name: 'Status',
      implements: ['HasLabel'],
    });
    expect(en.members.map((m) => m.member)).toEqual(['case', 'case', 'const', 'method']);
    const ret = en.members[3]?.body?.[0];
    if (ret?.kind !== 'return' || ret.expr?.kind !== 'match') throw new Error('match');
    expect(ret.expr.arms).toHaveLength(2);
    expect(ret.expr.arms[0]?.conditions).toHaveLength(2);
    expect(ret.expr.arms[1]?.conditions).toBeNull();
    const call = (f.body[1] as { expr: { value: PhpCall } }).expr.value;
    expect(call.args.map((a: PhpArg) => [a.name, a.spread])).toEqual([
      ['a', false],
      ['b', false],
      [undefined, true],
    ]);
    expect((f.body[2] as { expr: { value: PhpCall } }).expr.value).toMatchObject({
      kind: 'call',
      firstClass: true,
      args: [],
    });
    expect((f.body[3] as { expr: { value: PhpMethodCall } }).expr.value).toMatchObject({
      kind: 'method_call',
      firstClass: true,
    });
    expect((f.body[4] as { expr: { value: object } }).expr.value).toMatchObject({
      kind: 'static_call',
      firstClass: true,
    });
  });

  it('reads nullsafe, destructuring and static/global/unset', () => {
    const f = parsePhp(`<?php
$a = $o?->p?->q();
[$x, [$y, $z]] = $arr;
['id' => $id, 'name' => $n] = $row;
list($p, , $q) = $arr;
foreach ($rows as ['a' => $a1, 'b' => $b1]) {}
global $wpdb, $post;
static $cache = [], $n2;
unset($a, $b['k']);
`);
    expect(f.skipped).toEqual([]);
    const [s1, s2, s3, s4, s5, s6, s7, s8] = f.body;
    expect((s1 as { expr: { value: PhpExpr } }).expr.value).toMatchObject({
      kind: 'method_call',
      nullsafe: true,
    });
    const t2 = (s2 as { expr: { target: PhpExpr } }).expr.target;
    expect(t2.kind).toBe('array');
    const t3 = (s3 as { expr: { target: PhpExpr } }).expr.target;
    if (t3.kind !== 'array') throw new Error('arr');
    expect(t3.items[0]?.key).toMatchObject({ value: 'id' });
    const t4 = (s4 as { expr: { target: PhpExpr } }).expr.target;
    if (t4.kind !== 'array') throw new Error('arr');
    expect(t4.items.map((i) => i.empty === true)).toEqual([false, true, false]);
    expect(s5).toMatchObject({ kind: 'foreach', value: { kind: 'array' } });
    expect(s6).toMatchObject({ kind: 'global', names: ['wpdb', 'post'] });
    expect(s7).toMatchObject({ kind: 'static_var' });
    expect(s8).toMatchObject({ kind: 'unset' });
  });

  it('reads try/catch, switch, do-while, for, labels and goto', () => {
    const f = parsePhp(`<?php
try { a(); } catch (A | \\B $e) { b(); } catch (C) { } finally { c(); }
switch ($x) { case 1: case 2: foo(); break; default: bar(); }
do { $i++; } while ($i < 3);
for ($i = 0, $j = 1; $i < 3; $i++, $j--) { continue; }
goto end;
end:
echo 1;
`);
    expect(f.skipped).toEqual([]);
    const kinds = f.body.map((s) => s.kind);
    expect(kinds).toEqual(['try', 'switch', 'do_while', 'for', 'break', 'break', 'echo']);
    const t = f.body[0];
    if (t?.kind !== 'try') throw new Error('try');
    expect(t.catches.map((c) => [c.types, c.variable])).toEqual([
      [['A', 'B'], 'e'],
      [['C'], null],
    ]);
    expect(t.finally).not.toBeNull();
  });

  it('reads group use, namespace forms and declare', () => {
    const f = parsePhp(`<?php
declare(strict_types=1);
namespace A\\B;
use Foo\\{Bar, Baz as Q, function f, const C};
use function Foo\\g;
const X = 1, Y = 2;
namespace C { class K {} }
`);
    expect(f.skipped).toEqual([]);
    expect(f.body.map((s) => s.kind)).toEqual(['namespace', 'namespace']);
    const ns = f.body[0];
    if (ns?.kind !== 'namespace') throw new Error('ns');
    const use = ns.body[0];
    if (use?.kind !== 'use') throw new Error('use');
    expect(use.uses).toEqual([
      { name: 'Foo\\Bar', alias: 'Bar', useKind: 'class' },
      { name: 'Foo\\Baz', alias: 'Q', useKind: 'class' },
      { name: 'Foo\\f', alias: 'f', useKind: 'function' },
      { name: 'Foo\\C', alias: 'C', useKind: 'const' },
    ]);
    expect(ns.body.map((s) => s.kind)).toEqual(['use', 'use', 'const_stmt']);
  });

  it('reads misc expressions', () => {
    expect(expr('new class($a) extends Base { public function f() {} }')).toMatchObject({
      kind: 'new',
      anonymousClass: { name: '', extends: ['Base'] },
    });
    expect(expr('static function () { return 1; }')).toMatchObject({
      kind: 'closure',
      isStatic: true,
    });
    expect(expr('fn($x) => $x * 2')).toMatchObject({ kind: 'closure', arrow: true });
    expect(expr('isset($a, $b[1])')).toMatchObject({ kind: 'isset' });
    expect(expr('empty($a)')).toMatchObject({ kind: 'empty' });
    expect(expr('(string) $a')).toMatchObject({ kind: 'cast', type: 'string' });
    expect(expr('(INTEGER)$a')).toMatchObject({ kind: 'cast', type: 'int' });
    expect(expr('@file_get_contents($u)')).toMatchObject({ kind: 'unary', op: '@' });
    expect(expr('include_once __DIR__ . "/a.php"')).toMatchObject({
      kind: 'unary',
      op: 'include_once',
    });
    expect(expr('clone $a->b')).toMatchObject({
      kind: 'unary',
      op: 'clone',
      expr: { kind: 'property' },
    });
    expect(expr('$a ?: $b')).toMatchObject({ kind: 'ternary', then: null });
    expect(expr('print "x"')).toMatchObject({ kind: 'unary', op: 'print' });
    expect(expr('$x++')).toMatchObject({ kind: 'unary', op: '++', prefix: false });
    expect(expr('--$x')).toMatchObject({ kind: 'unary', op: '--', prefix: true });
    expect(expr('exit(1)')).toMatchObject({ kind: 'call', callee: { name: 'exit' } });
    expect(expr('die')).toMatchObject({ kind: 'call', callee: { name: 'die' }, args: [] });
    expect(expr('$a instanceof \\Foo\\Bar')).toMatchObject({
      kind: 'instanceof',
      class: { name: 'Foo\\Bar' },
    });
    expect(expr('$$name')).toMatchObject({ kind: 'variable_variable' });
    expect(expr('${$a . "b"}')).toMatchObject({ kind: 'variable_variable' });
    expect(expr('$o->$m()')).toMatchObject({ kind: 'method_call', name: null });
    expect(expr('$o->{$n}')).toMatchObject({ kind: 'property', name: null });
    expect(expr('Foo::$bar')).toMatchObject({ kind: 'static_property', name: 'bar' });
    expect(expr('static::make()')).toMatchObject({
      kind: 'static_call',
      class: { name: 'static' },
    });
    expect(expr('Foo::class')).toMatchObject({ kind: 'class_const', name: 'class' });
    expect(expr('\\strlen($a)')).toMatchObject({ kind: 'call', callee: { name: 'strlen' } });
    expect(expr('$f = &$g')).toMatchObject({ kind: 'assign', byRef: true });
    expect(expr('1_000 + 0x1F + 0b11 + 0o17 + 1.5e3 + .5')).toMatchObject({ kind: 'binary' });
    expect(
      expr('function &() use (&$a, $b): ?int { yield 1; yield $k => $v; yield from f(); }'),
    ).toMatchObject({
      kind: 'closure',
      byRefReturn: true,
      uses: [
        { name: 'a', byRef: true },
        { name: 'b', byRef: false },
      ],
    });
  });

  it('turns a backtick into unknown and records it', () => {
    const f = parsePhp('<?php $x = `ls -la`; foo();');
    expect(f.skipped).toEqual([{ reason: 'backtick', line: 1, column: 12 }]);
    const a = f.body[0] as { expr: { value: PhpExpr } };
    expect(a.expr.value).toMatchObject({ kind: 'unknown', reason: 'backtick' });
    expect(f.body).toHaveLength(2);
  });

  it('stops at __halt_compiler', () => {
    const f = parsePhp('<?php foo(); __halt_compiler(); \u0001\u0002 garbage ( [ {');
    expect(f.body).toHaveLength(1);
  });

  it('skips comments and attributes', () => {
    const f = parsePhp(`<?php
// line ?> <?php bar();
# hash
#[A("]", [1, 2])] function f() {}
/** doc */ /* c */ foo(); // end
`);
    expect(f.skipped).toEqual([]);
    expect(f.body.map((s) => s.kind)).toEqual(['inline_html', 'expr', 'function', 'expr']);
  });
});

describe('precedence and associativity', () => {
  it('binds + tighter than . (PHP 8)', () => {
    const e = expr('$a . $b + $c') as PhpBinary;
    expect(e).toMatchObject({
      op: '.',
      left: { kind: 'variable', name: 'a' },
      right: { kind: 'binary', op: '+' },
    });
  });

  it('binds << tighter than . and * tighter than +', () => {
    const e = expr('$a . $b << 2') as PhpBinary;
    expect(e).toMatchObject({ op: '.', right: { op: '<<' } });
    const m = expr('$a + $b * $c') as PhpBinary;
    expect(m).toMatchObject({ op: '+', right: { op: '*' } });
  });

  it('is left associative for . and right associative for ?? and **', () => {
    const c = expr('$a . $b . $c') as PhpBinary;
    expect(c).toMatchObject({ op: '.', left: { op: '.' }, right: { kind: 'variable', name: 'c' } });
    const n = expr('$a ?? $b ?? $c') as PhpBinary;
    expect(n).toMatchObject({ op: '??', left: { name: 'a' }, right: { op: '??' } });
    const p = expr('2 ** 3 ** 2') as PhpBinary;
    expect(p).toMatchObject({ op: '**', right: { op: '**' } });
  });

  it('binds ** tighter than unary minus', () => {
    expect(expr('-2 ** 2')).toMatchObject({
      kind: 'unary',
      op: '-',
      expr: { kind: 'binary', op: '**' },
    });
    expect(expr('2 ** -1')).toMatchObject({
      kind: 'binary',
      op: '**',
      right: { kind: 'unary', op: '-' },
    });
  });

  it('parses assignment inside expressions', () => {
    expect(expr('$a && $b = 5')).toMatchObject({
      kind: 'binary',
      op: '&&',
      right: { kind: 'assign' },
    });
    expect(expr('!$a = foo()')).toMatchObject({ kind: 'unary', op: '!', expr: { kind: 'assign' } });
    expect(expr('$a = $b = 3')).toMatchObject({ kind: 'assign', value: { kind: 'assign' } });
    expect(expr('$a = $b and $c')).toMatchObject({
      kind: 'binary',
      op: 'and',
      left: { kind: 'assign' },
    });
    expect(expr('$a = $b ? $c : $d')).toMatchObject({ kind: 'assign', value: { kind: 'ternary' } });
    expect(expr('$a .= "x" . $b')).toMatchObject({
      kind: 'assign',
      op: '.=',
      value: { kind: 'binary' },
    });
    expect(expr('$a ??= []')).toMatchObject({ kind: 'assign', op: '??=' });
  });

  it('applies ! below instanceof', () => {
    expect(expr('!$a instanceof B')).toMatchObject({
      kind: 'unary',
      op: '!',
      expr: { kind: 'instanceof' },
    });
  });

  it('orders comparison, equality, logical and ternary', () => {
    expect(expr('$a < $b == $c')).toMatchObject({ op: '==', left: { op: '<' } });
    expect(expr('$a || $b && $c')).toMatchObject({ op: '||', right: { op: '&&' } });
    expect(expr('$a ? $b : $c ?? $d')).toMatchObject({ kind: 'ternary', else: { op: '??' } });
    expect(expr('$a or $b and $c')).toMatchObject({ op: 'or', right: { op: 'and' } });
    expect(expr('$a | $b & $c ^ $d')).toMatchObject({ op: '|' });
  });

  it('chains elseif iteratively and nests it as else ifs', () => {
    const f = only('if ($a) {} elseif ($b) {} else if ($c) {} else {}', 'if');
    expect(f.else?.[0]).toMatchObject({ kind: 'if', else: [{ kind: 'if', else: [] }] });
  });
});

describe('spans are exact', () => {
  const src = `<?php
$order = wc_get_order($order_id);
$data = ['phone' => $order->get_billing_phone(), 'n' => 1, ...$more, 'k' => &$ref];
$x = ($a + $b) * foo(a: $c, ...$d);
$s = "Tel: {$phone}, mail $mail->addr and \\\${esc}";
$closure = static fn($v) => $v . "x";
$m = $obj?->method($a)->other();
`;
  const f = parsePhp(src);
  const text = (n: { start: number; end: number }) => slice(src, n);

  it('covers calls from the callee to the closing parenthesis', () => {
    const a = f.body[0] as { expr: { value: PhpCall }; start: number; end: number };
    expect(text(a.expr.value)).toBe('wc_get_order($order_id)');
    expect(text(a.expr.value.callee)).toBe('wc_get_order');
    expect(text(a.expr.value.args[0] as PhpArg)).toBe('$order_id');
    expect(text(a as { start: number; end: number })).toBe('$order = wc_get_order($order_id);');
  });

  it('covers array items from the key to the value, not the comma', () => {
    const d = f.body[1] as { expr: { value: PhpExpr } };
    const arr = d.expr.value;
    if (arr.kind !== 'array') throw new Error('arr');
    expect(arr.items.map((i) => text(i))).toEqual([
      "'phone' => $order->get_billing_phone()",
      "'n' => 1",
      '...$more',
      "'k' => &$ref",
    ]);
    const mc = arr.items[0]?.value as PhpMethodCall;
    expect(text(mc.nameSpan)).toBe('get_billing_phone');
    expect(text(mc)).toBe('$order->get_billing_phone()');
    expect(text(arr)).toBe(
      "['phone' => $order->get_billing_phone(), 'n' => 1, ...$more, 'k' => &$ref]",
    );
  });

  it('includes parentheses in the span of the expression they open', () => {
    const e = f.body[2] as { expr: { value: PhpBinary } };
    expect(text(e.expr.value)).toBe('($a + $b) * foo(a: $c, ...$d)');
    expect(text(e.expr.value.left)).toBe('$a + $b');
    const call = e.expr.value.right as PhpCall;
    expect(call.args.map((a) => text(a))).toEqual(['a: $c', '...$d']);
  });

  it('points interpolated parts into the string', () => {
    const e = f.body[3] as { expr: { value: PhpExpr } };
    const s = e.expr.value;
    if (s.kind !== 'interpolated') throw new Error('interp');
    expect(s.parts.map((p) => text(p))).toEqual(['$phone', '$mail->addr']);
    expect((s.partSpans ?? []).map((p) => text(p))).toEqual(['{$phone}', '$mail->addr']);
  });

  it('covers arrow functions and chains', () => {
    const e = f.body[4] as { expr: { value: PhpExpr } };
    expect(text(e.expr.value)).toBe('static fn($v) => $v . "x"');
    const m = f.body[5] as { expr: { value: PhpMethodCall } };
    expect(text(m.expr.value)).toBe('$obj?->method($a)->other()');
    expect(text(m.expr.value.object)).toBe('$obj?->method($a)');
  });

  it('reports 1-based line and column', () => {
    const a = f.body[0] as { expr: { value: PhpCall } };
    expect(a.expr.value).toMatchObject({ line: 2, column: 10 });
    const f2 = parsePhp('<?php\n\n   foo(\n  1);');
    expect(f2.body[0]).toMatchObject({ line: 3, column: 4, start: 10 });
  });

  it('counts UTF-16 offsets', () => {
    const t = "<?php $a = ['zażółć 😀' => $x, 'k' => $y];";
    const f3 = parsePhp(t);
    const st = f3.body[0] as { expr: { value: { items: { start: number; end: number }[] } } };
    expect(st.expr.value.items.map((i) => t.slice(i.start, i.end))).toEqual([
      "'zażółć 😀' => $x",
      "'k' => $y",
    ]);
  });
});

describe('broken files', () => {
  it.each([
    ['<?php $a = "abc;', 'unterminated_string'],
    ["<?php $a = 'abc;", 'unterminated_string'],
    ['<?php /* open', 'unterminated_comment'],
    ['<?php $a = <<<EOT\nabc\n', 'unterminated_heredoc'],
    ['<?php foo(1, 2;', 'unbalanced_brackets'],
    ['<?php function f() { if (1) {', 'unbalanced_brackets'],
    ['<?php foo(]);', 'unbalanced_brackets'],
    ['<?php #[Attr(1)', 'unterminated_attribute'],
    ['<?php $a = `ls', 'unterminated_string'],
  ])('throws %j as %s', (code, reason) => {
    const e = thrown(code);
    expect(e.reason).toBe(reason);
    expect(e.line).toBeGreaterThanOrEqual(1);
    expect(e.column).toBeGreaterThanOrEqual(1);
  });

  it('throws too_deep past 500 nested levels', () => {
    expect(thrown(`<?php $a = ${'['.repeat(600)}${']'.repeat(600)};`).reason).toBe('too_deep');
    expect(thrown(`<?php ${'if (1) {'.repeat(600)}${'}'.repeat(600)}`).reason).toBe('too_deep');
    expect(() => parsePhp(`<?php $a = ${'['.repeat(100)}${']'.repeat(100)};`)).not.toThrow();
  });

  it('handles very long chains without depth limits', () => {
    const concat = `<?php $a = ${Array.from({ length: 20000 }, (_, i) => `'p${i}'`).join(' . ')};`;
    const f = parsePhp(concat);
    expect(f.skipped).toEqual([]);
    const elseifs = `<?php if ($a) {} ${Array.from({ length: 5000 }, (_, i) => `elseif ($a == ${i}) { f(); }`).join(' ')} else {}`;
    expect(parsePhp(elseifs).skipped).toEqual([]);
  });
});

describe('skipped constructs', () => {
  it('records what it cannot read and goes on', () => {
    const f = parsePhp(`<?php
foo();
$a = ;
bar($x +);
class A { public $v = ; public function ok() { return 1; } }
baz();
`);
    expect(f.skipped.map((s) => [s.reason, s.line])).toEqual([
      ['expected_expression', 3],
      ['expected_expression', 4],
      ['expected_expression', 5],
    ]);
    const kinds = f.body.map((s) => s.kind);
    expect(kinds).toEqual(['expr', 'unknown_stmt', 'unknown_stmt', 'class', 'expr']);
    const cls = f.body[3] as PhpClass;
    expect(cls.members.map((m) => m.name)).toEqual(['ok']);
  });

  it('keeps a block-like statement together when its header fails', () => {
    const f = parsePhp(`<?php
if ($a ==) { foo(); bar(); }
after();
`);
    expect(f.body.map((s) => s.kind)).toEqual(['unknown_stmt', 'expr']);
    expect(f.skipped).toHaveLength(1);
  });

  it('recovers inside a function body', () => {
    const f = parsePhp(`<?php
function f() {
    $a = 1;
    $b = % 2;
    return $a;
}
`);
    const fn = f.body[0];
    if (fn?.kind !== 'function') throw new Error('fn');
    expect(fn.body.map((s) => s.kind)).toEqual(['expr', 'unknown_stmt', 'return']);
  });

  it('keeps no source text in reasons, skipped entries or errors', () => {
    const secret = 'S3CR3T_VALUE_4242';
    const inputs = [
      `<?php $a = "${secret}" + ;`,
      `<?php $${secret} = ; foo('${secret}');`,
      `<?php $a = "x {$${secret} + } y";`,
      `<?php $a = \`${secret}\`;`,
      `<?php $a = "${secret}`,
      `<?php /* ${secret}`,
      `<?php foo('${secret}'`,
      `<?php $a = <<<${secret}\nbody`,
      `<?php class ${secret} { public function ${secret}( { } }`,
    ];
    for (const code of inputs) {
      try {
        const f = parsePhp(code);
        const dump =
          JSON.stringify(f.skipped) +
          JSON.stringify(f.body.filter((s) => s.kind === 'unknown_stmt'));
        expect(dump).not.toContain(secret);
        const collect = JSON.stringify(f.body, (k, v: unknown) =>
          k === 'reason' ? v : typeof v === 'object' ? v : undefined,
        );
        expect(collect).not.toContain(secret);
      } catch (e) {
        expect(e).toBeInstanceOf(PhpSyntaxError);
        const err = e as PhpSyntaxError;
        expect(err.message).not.toContain(secret);
        expect(err.reason).toMatch(/^[a-z_]+$/);
      }
    }
  });

  it('turns a broken interpolation into unknown without failing the file', () => {
    const f = parsePhp('<?php $a = "x {$b + } y"; foo();');
    expect(f.body).toHaveLength(2);
    expect(f.skipped.map((s) => s.reason)).toEqual(['interpolation_syntax']);
    const a = f.body[0] as { expr: { value: { parts: PhpExpr[] } } };
    expect(a.expr.value.parts[0]).toMatchObject({
      kind: 'unknown',
      reason: 'interpolation_syntax',
    });
  });
});

describe('performance', () => {
  it('parses a 5 MB generated file in well under 2 s', () => {
    const unit = `
function handler_N($order_id, array $opts = []) {
    $order = wc_get_order($order_id);
    $phone = $order->get_billing_phone();
    $msg = 'Order ' . $order_id . ' phone ' . $phone . " for {$order->get_billing_email()} ok";
    if ($phone && !empty($opts['log'])) {
        wc_get_logger()->info($msg, ['source' => 'demo', 'ctx' => [1, 2, 3]]);
    } elseif ($opts) {
        foreach ($opts as $k => $v) { $x[$k] = $v ?? null; }
    }
    return wp_remote_post('https://api.example.com/v1/hook', ['body' => wp_json_encode(['phone' => $phone, 'm' => $msg])]);
}
`;
    const parts: string[] = ['<?php\n'];
    let size = 0;
    for (let i = 0; size < 5 * 1024 * 1024; i++) {
      const u = unit.replace('handler_N', `handler_${i}`);
      parts.push(u);
      size += u.length;
    }
    const src = parts.join('');
    expect(src.length).toBeGreaterThanOrEqual(5 * 1024 * 1024);
    const t0 = performance.now();
    const f = parsePhp(src);
    const ms = performance.now() - t0;
    expect(f.skipped).toEqual([]);
    expect(f.body.length).toBeGreaterThan(5000);
    console.info(`php parse of ${src.length} chars: ${Math.round(ms)} ms`); // eslint-disable-line no-console
    expect(ms).toBeLessThan(2000);
  });
});
