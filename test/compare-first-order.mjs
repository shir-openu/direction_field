// node --expose-internals test/compare-first-order.mjs
// The old fixtures and the reference reader both come from the same base commit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import '../equation-reader.js';
import { INSTRUCTIONS, SOLUTION_SCHEMA } from '../api/_instructions.js';

const require = createRequire(import.meta.url);
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');
const { full } = require('internal/deps/acorn/acorn-walk/dist/walk');
const base = process.argv[2] || 'd786f48';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const original = path => git('show', base + ':' + path);
const old = vm.runInNewContext(original('equation-reader.js') + '\nDFRead.read');
const sources = { exercises: new Set(), presets: new Set(), tests: new Set() };
const exercises = JSON.parse(original('exercises.json')).items;
for (const e of exercises) for (const key of ['eq', 'tex', 'draw']) if (e[key]) sources.exercises.add(e[key]);
const page = original('index.html');
for (const match of page.matchAll(/\beq:\s*("(?:\\.|[^"\\])*")/g)) sources.presets.add(JSON.parse(match[1]));

function collectStrings(value) {
  if (typeof value === 'string') sources.tests.add(value);
  else if (value && typeof value === 'object') Object.values(value).forEach(collectStrings);
}
const files = git('ls-tree', '-r', '--name-only', base, 'test').trim().split(/\r?\n/);
for (const file of files) {
  const source = original(file);
  if (file.endsWith('.json')) { collectStrings(JSON.parse(source)); continue; }
  if (!file.endsWith('.mjs')) continue;
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const bindings = new Map(), values = new Map();
  full(ast, n => {
    let v;
    if (n.type === 'Literal') v = n.value;
    if (n.type === 'Identifier') v = bindings.get(n.name);
    if (n.type === 'VariableDeclarator') bindings.set(n.id.name, values.get(n.init));
    if (n.type === 'TemplateLiteral' && !n.expressions.length) v = n.quasis[0].value.cooked;
    if (n.type === 'BinaryExpression' && n.operator === '+' && values.has(n.left) && values.has(n.right)) {
      v = values.get(n.left) + values.get(n.right);
    }
    if (n.type === 'CallExpression' && n.callee.property?.name === 'repeat') {
      const s = values.get(n.callee.object), count = values.get(n.arguments[0]);
      if (typeof s === 'string' && Number.isInteger(count) && count >= 0 && count < 10000) v = s.repeat(count);
    }
    if (typeof v === 'string') sources.tests.add(v);
    if (typeof v === 'number' || typeof v === 'string') values.set(n, v);
  });
}

const inputs = new Set(), counts = {};
// access.test constructs its retry and quota equations from loop counters.
// Include every iteration, even iterations normally skipped after a refusal.
for (const k of [31, 32, 33, ...Array.from({ length: 40 }, (_, i) => 100+i)]) {
  sources.tests.add("y' = " + k + 'y');
}
function firstOrder(s) { const r=old(s); return r.ok && (r.order || 1)===1; }
for (const [name, strings] of Object.entries(sources)) {
  let accepted = 0;
  for (const s of strings) if (firstOrder(s)) { inputs.add(s); accepted++; }
  counts[name] = { candidates: strings.size, accepted };
}
// The page also feeds its own displayed strings back to the reader.
for (const text of [...inputs]) {
  const ref = old(text);
  for (const s of [ref.plain, ref.tex]) if (firstOrder(s)) inputs.add(s);
}
let slopes = 0;
for (const text of inputs) {
  const a = old(text), b = globalThis.DFRead.read(text);
  assert.equal(b.order, 1, text);
  for (const field of ['plain', 'tex']) assert.equal(b[field], a[field], field + ' of ' + text);
  assert.equal(b.key(), a.key(), 'cache key of ' + text);
  assert.equal(JSON.stringify(b.initial), JSON.stringify(a.initial), 'initial of ' + text);
  for (let i = 0; i < 60; i++) {
    const x = ((i * 37) % 61 - 30) / 7, y = ((i * 23) % 59 - 29) / 9;
    assert.ok(Object.is(b.slope(x, y), a.slope(x, y)), 'slope of ' + text + ' at ' + [x, y]); slopes++;
  }
}
const reference = await import('data:text/javascript;base64,' + Buffer.from(original('api/_instructions.js')).toString('base64'));
assert.equal(INSTRUCTIONS, reference.INSTRUCTIONS);
assert.equal(JSON.stringify(SOLUTION_SCHEMA), JSON.stringify(reference.SOLUTION_SCHEMA));
console.log(JSON.stringify({ base, exerciseRows: exercises.length, counts, uniqueInputs: inputs.size, slopeComparisons: slopes,
  firstOrderPromptBytes: Buffer.byteLength(INSTRUCTIONS), firstOrderSchemaBytes: Buffer.byteLength(JSON.stringify(SOLUTION_SCHEMA)), differences: 0 }));
