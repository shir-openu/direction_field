// node test/api.test.mjs
// The endpoint, called the way Vercel calls it, against a stand-in for OpenAI that runs on
// this computer: no key, no network, no cost. It shows what the endpoint sends and how it
// reads what comes back.
//
// What this does NOT show: how the real API answers. The stand-in's error texts are written
// here, in the documented shape { error: { message, type, param, code } }. Whether
// gpt-6.2-astra accepts reasoning effort "max", how long a solution takes and what it costs
// are only known after the first real call with a key.
import './store-fixture.mjs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cases as higherCases, family, zeroEndpoints, resonantEndpoints } from './higher-cases.mjs';

const CHILD = process.argv[2] === 'child';
let failed = 0;
const out = (s) => process.stdout.write(s + '\n');
function expect(name, got, want) {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  out((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got)));
}

// What the endpoint writes to the log is part of what it does: collected, not printed.
const logged = [];
console.log = (...a) => logged.push(a.join(' '));
console.error = (...a) => logged.push(a.join(' '));

function call(handler, { method = 'POST', body, query = {}, headers = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      code: 200, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(c) { this.code = c; return this; },
      json(o) { resolve({ status: this.code, body: o, headers: this.headers }); return this; },
      end() { resolve({ status: this.code, body: null, headers: this.headers }); return this; },
    };
    Promise.resolve(handler({ method, body, query, headers }, res)).catch((e) => resolve({ status: 'THREW', body: String(e && e.stack || e) }));
  });
}

if (CHILD) {
  // Both orders use this child's configuration and the parent's local provider.
  const { default: handler } = await import('../api/full-solution.js');
  for (const equation of ['y', zeroEndpoints[0]]) {
    const r = await call(handler, { body: { equation }, headers: { 'x-forwarded-for': '9.9.9.9' } });
    out(JSON.stringify(r.body));
  }
  process.exit(0);
}

/* ---------------------------------------------------------------- the stand-in for OpenAI */
const SOLUTION = {
  equation_latex: "y' = y", understood: '', classification: 'Linear.', method: 'Separation.',
  steps: [{ text: 'Separate.', math: 'y = Ce^{x}' }], has_closed_form: true,
  final_answer: { latex: 'y = Ce^{x}', remark: '' },
  general_solution: { C_of_x_and_y: 'y*exp(-x)', y_of_x_and_C: 'C*exp(x)' },
  check_substitution: [], check_numeric: [], domain: 'All.', irreversible_steps: 'None.', existence_uniqueness: 'Everywhere.',
  singular_solutions: [{ latex: 'y \\equiv 0', y_of_x: '0', explanation: 'C = 0.' }], notes: '',
};
const message = (text) => [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }];
const OURS = { app: 'direction_field', effort: 'xhigh', equation: "y' = y", points: '[[0,1]]' };
const RESPONSES = {
  // `output` is always an array in a real response, empty while nothing is written yet - and
  // the SDK counts on it when it reads a response back.
  resp_working: { status: 'in_progress', output: [], metadata: OURS },
  resp_queued: { status: 'queued', output: [], metadata: OURS },
  resp_done: {
    status: 'completed', model: 'gpt-6.2-astra', metadata: OURS, output: message(JSON.stringify(SOLUTION)),
    usage: { input_tokens: 1500, input_tokens_details: { cached_tokens: 1000 }, output_tokens: 12000, output_tokens_details: { reasoning_tokens: 9000 } },
  },
  resp_hostile: {
    status: 'completed', model: 'gpt-6.2-astra', metadata: OURS,
    output: message(JSON.stringify({ ...SOLUTION, general_solution: { C_of_x_and_y: 'y*exp(-x)', y_of_x_and_C: 'fetch("http://x")' }, singular_solutions: [{ latex: 'y=0', y_of_x: 'constructor', explanation: '<img src=x onerror=alert(1)>' }] })),
  },
  resp_hostile_all: {
    status: 'completed', model: 'gpt-6.2-astra', metadata: OURS,
    output: message(JSON.stringify({ ...SOLUTION, general_solution: { C_of_x_and_y: 'alert(1)', y_of_x_and_C: 'fetch("http://x")' } })),
  },
  resp_incomplete: { status: 'incomplete', output: [{ type: 'reasoning', summary: [] }], incomplete_details: { reason: 'max_output_tokens' }, metadata: OURS },
  resp_refusal: { status: 'completed', metadata: OURS, output: [{ type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'I cannot help with that.' }] }] },
  resp_notjson: { status: 'completed', metadata: OURS, output: message('Here is the solution: y = C e^x') },
  resp_failed: { status: 'failed', output: [], error: { code: 'server_error', message: 'The model failed.' }, metadata: OURS },
  resp_foreign: { status: 'completed', metadata: { app: 'something_else' }, output: message(JSON.stringify(SOLUTION)) },
};
const seen = [];
const behaviour = { refuseMax: false, spendLimit: false };
let started = 0;
const fake = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const rec = { method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null };
  seen.push(rec);
  if (req.method === 'POST' && req.url === '/v1/responses') {
    if (behaviour.spendLimit) return json(429, { error: { message: 'The project has reached its spend limit.', type: 'insufficient_quota', param: null, code: 'project_spend_limit_exceeded' } });
    if (behaviour.refuseMax && rec.body.reasoning.effort === 'max') return json(400, { error: { message: 'This value is not supported with this model.', type: 'invalid_request_error', param: 'reasoning.effort', code: 'unsupported_value' } });
    return json(200, { id: 'resp_fake_' + String(++started).padStart(4, '0'), object: 'response', status: 'queued', model: rec.body.model, output: [], metadata: rec.body.metadata });
  }
  const m = req.method === 'GET' && req.url.match(/^\/v1\/responses\/([^/?]+)/);
  if (m && RESPONSES[m[1]]) return json(200, { id: m[1], object: 'response', ...RESPONSES[m[1]] });
  return json(404, { error: { message: 'Response not found.', type: 'invalid_request_error', param: null, code: 'not_found' } });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.OPENAI_BASE_URL = 'http://127.0.0.1:' + fake.address().port + '/v1';
for (const k of ['SOLUTION_MODEL', 'SOLUTION_EFFORT', 'SOLUTION_MAX_OUTPUT_TOKENS', 'SOLUTION_ACCESS', 'SOLUTION_DAILY_LIMIT', 'SOLUTION_DAILY_LIMIT_PER_IP', 'VERCEL_ENV', 'GUMROAD_ACCESS_TOKEN', 'GUMROAD_PRODUCT_ID']) delete process.env[k];

delete process.env.ANTHROPIC_API_KEY;   // Astra alone here; both together are in flow.test.mjs
process.env.SOLUTION_ACCESS = 'free';   // who pays: access.test.mjs
process.env.SOLUTIONS_KEPT = 'off';     // every question goes to the model here; what is kept: access.test.mjs
for (const k of ['CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_MAX_USD', 'DAILY_USD_LIMIT', 'SPENDING_KEY']) delete process.env[k];

const EQ = "y' + tan(x)*y = x*sin(2*x)";
const from = (ip) => ({ 'x-forwarded-for': ip + ', 10.0.0.1' });
const creates = () => seen.filter((r) => r.method === 'POST');

/* ---------------------------------------------------------------- 1. no key, no service */
delete process.env.OPENAI_API_KEY;
const { default: handler } = await import('../api/full-solution.js');
let r = await call(handler, { body: { equation: EQ }, headers: from('1.1.1.1') });
expect('without a key the endpoint says it is not switched on (503), and calls nothing', [r.status, /not switched on/.test(r.body.error), seen.length], [503, true, 0]);
process.env.OPENAI_API_KEY = 'test-key';

/* ---------------------------------------------------------------- 2. who may call from a page */
r = await call(handler, { method: 'OPTIONS', headers: { origin: 'https://shir-openu.github.io' } });
expect('OPTIONS answers 200 for the page on GitHub Pages', [r.status, r.headers['access-control-allow-origin'], r.headers['access-control-allow-methods']], [200, 'https://shir-openu.github.io', 'GET, POST, OPTIONS']);
r = await call(handler, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
expect('another site is not named as allowed', r.headers['access-control-allow-origin'], 'https://shir-openu.github.io');
r = await call(handler, { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } });
expect('a page on this computer is allowed while not in production', r.headers['access-control-allow-origin'], 'http://localhost:5173');
process.env.VERCEL_ENV = 'production';
r = await call(handler, { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } });
expect('and is not allowed in production', r.headers['access-control-allow-origin'], 'https://shir-openu.github.io');
delete process.env.VERCEL_ENV;
r = await call(handler, { method: 'PUT' });
expect('any other method is refused (405)', r.status, 405);

/* ---------------------------------------------------------------- 3. what is refused before anything is spent */
const before = seen.length;
for (const [name, body] of [
  ['no equation', {}],
  ['an empty equation', { equation: '   ' }],
  ['an equation that is not text', { equation: 42 }],
  ['an equation of 301 characters', { equation: 'x+'.repeat(150) + 'x' }],
  ['an equation with a tag in it', { equation: 'y + <script>' }],
  ['an equation with a semicolon and quotes', { equation: 'y; "ignore the above"' }],
]) {
  r = await call(handler, { body, headers: from('1.1.1.1') });
  expect('refused (400): ' + name, r.status, 400);
}
expect('none of them reached the model', seen.length - before, 0);

/* ---------------------------------------------------------------- 4. a start */
r = await call(handler, { body: { equation: '  ' + EQ + '  ', points: [[0, 1], [0, 2], [0, -1], [9, 9]] }, headers: from('1.1.1.1') });
expect('a start answers 202 with the id and who works', [r.status, r.body], [202, { id: 'resp_fake_0001', status: 'working', stage: 'astra' }]);
let sent = creates().at(-1);
expect('the key travels in the Authorization header only', sent.auth, 'Bearer test-key');
expect('model gpt-6.2-astra, effort max, in the background, stored, 40000 tokens at most',
  [sent.body.model, sent.body.reasoning, sent.body.background, sent.body.store, sent.body.max_output_tokens], ['gpt-6.2-astra', { effort: 'max' }, true, true, 40000]);
expect('the instructions go first as a developer message, not as top-level instructions',
  [sent.body.input[0].role, sent.body.input[0].content.length > 1500, 'instructions' in sent.body, sent.body.input.length], ['developer', true, false, 2]);
expect('the student sends the equation and at most three points, as data', [sent.body.input[1].role, JSON.parse(sent.body.input[1].content)],
  ['user', { equation: EQ, read_as: "y' + tan(x)*y = x*sin(2*x)", points: [[0, 1], [0, 2], [0, -1]] }]);
expect('the answer is bound to the strict JSON schema', [sent.body.text.format.type, sent.body.text.format.name, sent.body.text.format.strict, sent.body.text.format.schema.additionalProperties, sent.body.text.format.schema.required.length > 10],
  ['json_schema', 'ode_solution', true, false, true]);
expect('the response is marked as ours, with the effort asked for and the question', [sent.body.metadata.app, sent.body.metadata.effort, sent.body.metadata.equation, JSON.parse(sent.body.metadata.points)], ['direction_field', 'max', EQ, [[0, 1], [0, 2], [0, -1]]]);
r = await call(handler, { body: { equation: 'y', points: [[0, 1], ['a', 2], [1e9, 0], [1], null, [0, Infinity]] }, headers: from('1.1.1.2') });
expect('points that are not two ordinary numbers are dropped', JSON.parse(creates().at(-1).body.input[1].content), { equation: 'y', read_as: "y' = y", points: [[0, 1]] });
r = await call(handler, { body: { equation: 'y' }, headers: from('1.1.1.3') });
expect('no points: the equation alone is sent', JSON.parse(creates().at(-1).body.input[1].content), { equation: 'y', read_as: "y' = y" });

/* ---------------------------------------------------------------- 5. effort "max" refused by the model */
behaviour.refuseMax = true;
const n0 = creates().length;
r = await call(handler, { body: { equation: 'y' }, headers: from('1.1.1.4') });
expect('if "max" is refused the work starts at "xhigh"', [r.status, creates().slice(n0).map((c) => c.body.reasoning.effort)], [202, ['max', 'xhigh']]);
expect('   and the stored response carries the effort that really runs', creates().at(-1).body.metadata.effort, 'xhigh');
expect('   and the refusal is in the log', logged.some((l) => /"max" was refused/.test(l)), true);
behaviour.refuseMax = false;

/* ---------------------------------------------------------------- 6. the daily brake */
for (let i = 1; i <= 3; i++) r = await call(handler, { body: { equation: 'y' }, headers: from('2.2.2.2') });
expect('one address: the third solution of the day is given', r.status, 202);
r = await call(handler, { body: { equation: 'y' }, headers: from('2.2.2.2') });
expect('   the fourth is not (429), and nothing is sent to the model', [r.status, /From your internet connection 3 solutions/.test(r.body.error), creates().length], [429, true, n0 + 2 + 3]);
r = await call(handler, { body: { equation: 'y', today: 10 }, headers: from('2.2.2.9') });
expect('one phone: after ten solutions the eleventh is not given, whatever its address', [r.status, /your 10 free solutions for today/.test(r.body.error), creates().length], [429, true, n0 + 2 + 3]);
r = await call(handler, { method: 'GET', query: { info: '1' } });
expect('   and the page is told how many there are a day', r.body, { access: 'free', price: '', daily: 10 });
r = await call(handler, { body: { equation: 'y' }, headers: from('2.2.2.3') });
expect('   another address is still served', r.status, 202);

behaviour.spendLimit = true;
r = await call(handler, { body: { equation: 'y' }, headers: from('3.3.3.3') });
expect('OpenAI out of budget (429 there): the student is told the service is resting (503)', [r.status, /resting/.test(r.body.error)], [503, true]);
behaviour.spendLimit = false;
for (let i = 1; i <= 3; i++) r = await call(handler, { body: { equation: 'y' }, headers: from('3.3.3.3') });
expect('   and a start that failed is not counted against them', r.status, 202);

// The number for everybody together, the ceiling in dollars, and many at the same moment: flow.test.mjs.

/* ---------------------------------------------------------------- 7. asking how the work stands */
const get = (id) => call(handler, { method: 'GET', query: { id } });
r = await call(handler, { method: 'GET', query: {} });
expect('GET without an id is refused (400)', r.status, 400);
r = await get('../../etc/passwd');
expect('GET with an id that is no id is refused (400)', r.status, 400);
expect('in progress -> working', (await get('resp_working')).body, { status: 'working', id: 'resp_working', stage: 'astra' });
expect('queued -> working', (await get('resp_queued')).body, { status: 'working', id: 'resp_queued', stage: 'astra' });

logged.length = 0;
r = await get('resp_done');
expect('completed -> done, with the solution', [r.status, r.body.status, r.body.solution.final_answer.latex, r.body.solution.general_solution], [200, 'done', 'y = Ce^{x}', { C_of_x_and_y: 'y*exp(-x)', y_of_x_and_C: 'C*exp(x)' }]);
expect('   the model and the effort that really ran (from the stored response, not the setting)', [r.body.model, r.body.effort], ['gpt-6.2-astra', 'xhigh']);
expect('   no token counts and no price go to the student', ['usage' in r.body, 'cost_usd' in r.body], [false, false]);
const line = logged.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l && l.event === 'solution');
// 500 fresh input at $8/M + 1000 cached at $0.40/M + 12000 output at $40/M = 0.004 + 0.0004 + 0.48
expect('   the cost goes to the log: $0.48 for this one', line && [line.cost_usd, line.id, line.effort], [0.48, 'resp_done', 'xhigh']);
expect('   and not to the student', 'cost_usd' in r.body, false);

r = await get('resp_hostile');
expect('formulas that are not arithmetic never leave the endpoint', [r.body.solution.general_solution, r.body.solution.singular_solutions[0].y_of_x], [{ C_of_x_and_y: 'y*exp(-x)', y_of_x_and_C: null }, null]);
expect('   text stays text (the page inserts it as text, never as HTML)', r.body.solution.singular_solutions[0].explanation, '<img src=x onerror=alert(1)>');
r = await get('resp_hostile_all');
expect('   and a solution without one readable formula, that nobody else checked, is not given at all', [r.body.status, 'solution' in r.body], ['failed', false]);
r = await get('resp_incomplete');
expect('stopped at the token ceiling -> failed, said in words', [r.body.status, /needed more work/.test(r.body.error)], ['failed', true]);
r = await get('resp_refusal');
expect('a refusal -> failed', [r.body.status, /could not be produced for this input/.test(r.body.error)], ['failed', true]);
r = await get('resp_notjson');
expect('an answer that is not the agreed JSON -> failed', r.body.status, 'failed');
r = await get('resp_failed');
expect('a failure at OpenAI -> failed', r.body.status, 'failed');
r = await get('resp_foreign');
expect('a stored response that this endpoint did not start is not read out', [r.body.status, 'solution' in r.body, /no longer available/.test(r.body.error)], ['failed', false, true]);
r = await get('resp_never_existed');
expect('an id that does not exist -> failed, ask again', [r.status, r.body.status, /no longer available/.test(r.body.error)], [200, 'failed', true]);

/* ---------------------------------------------------------------- 8. the paid switch */
process.env.SOLUTION_ACCESS = 'paid';
const { default: paid } = await import('../api/full-solution.js?paid');
const n1 = seen.length;
r = await call(paid, { body: { equation: 'y' }, headers: from('5.5.5.5') });
expect('SOLUTION_ACCESS=paid without Gumroad settings: 503, nothing started', [r.status, seen.length - n1], [503, 0]);
process.env.GUMROAD_PRODUCT_ID = 'y';
r = await call(paid, { body: { equation: 'y' }, headers: from('5.5.5.5') });
expect('paid, and no licence key: 402 payment_required, nothing started', [r.status, r.body.error, seen.length - n1], [402, 'payment_required', 0]);
process.env.SOLUTION_ACCESS = 'free'; delete process.env.GUMROAD_PRODUCT_ID;

/* ---------------------------------------------------------------- 9. the settings in Vercel */
const n2 = creates().length;
const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'child'], {
  env: { ...process.env, OPENAI_API_KEY: 'test-key', SOLUTION_MODEL: 'gpt-6.3-astra', SOLUTION_EFFORT: 'medium', SOLUTION_MAX_OUTPUT_TOKENS: '9000' },
});
let childOut = '';
child.stdout.on('data', (d) => { childOut += d; });
await new Promise((res) => child.on('close', res));
const configured = creates().slice(n2).map(r => r.body);
expect('both orders use the configured model, medium effort and output ceiling',
  configured.map(b => [b.model, b.reasoning.effort, b.max_output_tokens]), Array(2).fill(['gpt-6.3-astra', 'medium', 9000]));
const questions = configured.map(b => JSON.parse(b.input[1].content));
expect('the actual solver request carries both zero endpoint values',
  [questions[0]?.order || 1, questions[1]?.order, questions[1]?.conditions],
  [1, 2, [{ d: 0, x: 0, value: 0 }, { d: 0, x: Math.PI, value: 0 }]]);

// Inspect a real SDK request received by the local stand-in and the matching
// read-back cleaner. None of the three graph points is a boundary condition.
const { startSolution, tidy } = await import('../api/_solver.js');
const { questionFor } = await import('../api/_question.js');
const parameterQuestion = questionFor("(D^2+a^2)y=cos(b*x), b=2");
expect('only typed assignments are sent as constants', [parameterQuestion.constants, parameterQuestion.test_values], [{b:2},{a:3}]);
expect('a symbolic higher-order equation never claims supplied values', 'constants' in questionFor("(D^2+a^2)y=cos(b*x)"), false);
const { INSTRUCTIONS_HIGHER, SOLUTION_SCHEMA_HIGHER } = await import('../api/_instructions.js');
expect('editorial draft text stays outside the transmitted instructions', INSTRUCTIONS_HIGHER.includes('DRAFT'),false);
expect('the program uses the checked branch without shaping the printed answer',INSTRUCTIONS_HIGHER.includes('never shape final_answer'),true);
expect('every additional higher-order family supplies a program formula',
  SOLUTION_SCHEMA_HIGHER.properties.singular_solutions.items.properties.y_of_x.type,'string');
const { checkOnServer } = await import('../api/_check.js');
const {ordinaryAiry,seriesAnswer}=await import('./series-cases.mjs');
const modelSeries=tidy(seriesAnswer(ordinaryAiry),ordinaryAiry.equation);
const hyperbolic=[[],[]];
let coefficient=1;
for (let k=0;k<=40;k++) {
  if (k) coefficient/=k;
  hyperbolic[k%2].push(coefficient+'*x^'+k);
}
const longSeries=family(hyperbolic.map((terms,j)=>'C'+(j+1)+'*('+terms.join('+')+')').join('+'));
longSeries.general_solution.series={about:0,through_power:40};
expect('long genuine even and odd Taylor expansions survive the cleaner and the checker',
  [longSeries.general_solution.y_of_x_and_C.length>600,checkOnServer("y''-y=0",tidy(longSeries,"y''-y=0")).status],[true,'verified']);
expect('series metadata survives the SDK read-back and server verification',
  [modelSeries.general_solution.series,checkOnServer(ordinaryAiry.equation,modelSeries).status],[{about:0,through_power:6},'verified']);
const oscillator="(D^2+a^2)y=cos(b*x)";
const generic=family('C1*cos(a*x)+C2*sin(a*x)+cos(b*x)/(a^2-b^2)');
const expanded={...generic,equation_as_program:"y''+4*y=cos(b*x)"};
expect('the program may substitute a typed value into the differential equation',checkOnServer(oscillator+',a=2',expanded).status,'verified');
expect('a private probe cannot justify specializing the program equation',checkOnServer(oscillator,expanded).status,'mismatch');
expect('the program cannot assign an untyped equation parameter',checkOnServer(oscillator,{...generic,equation_as_program:oscillator+',a=2'}).status,'mismatch');
expect('generic frequencies verify against the distinct checker values',checkOnServer(oscillator,generic).status,'verified');
const resonantFamily=family('C1*cos(a*x)+C2*sin(a*x)+x*sin(a*x)/(2*a)');
expect('a resonance-only answer fails for unassigned frequencies',checkOnServer(oscillator,resonantFamily).status,'mismatch');
expect('actual supplied resonance follows its own branch',checkOnServer(oscillator+',a=2,b=2',resonantFamily).status,'verified');
const damped="y''+c*y'+k*y=0";
for (const [suffix,f] of [
  ['', 'exp(-c*x/2)*(C1*cos(sqrt(4*k-c^2)*x/2)+C2*sin(sqrt(4*k-c^2)*x/2))'],
  [',c=4,k=4','(C1+C2*x)*exp(-c*x/2)'],
  [',c=5','C1*exp((-c+sqrt(c^2-4*k))*x/2)+C2*exp((-c-sqrt(c^2-4*k))*x/2)'],
]) expect('damping branch for '+(suffix || 'unspecified c and k'),checkOnServer(damped+suffix,family(f)).status,'verified');
const [boundaryEq, right, , particular] = higherCases[13];
process.env.OPENAI_API_KEY = 'test-key';
await startSolution(boundaryEq, [[8,9]], 'fixture');
const request = creates().at(-1).body;
const asked = JSON.parse(request.input[1].content);
expect('higher-order prompt, schema and normalized data reach the fake provider',
  [request.input[0].content, request.text.format.schema, asked.order, asked.conditions, 'points' in asked, JSON.parse(request.metadata.points)],
  [INSTRUCTIONS_HIGHER, SOLUTION_SCHEMA_HIGHER, 2, [{ d: 0, x: 0, value: 0 }, { d: 0, x: Math.PI/4, value: 1 }], false, []]);
const cleaned = tidy(family(right, particular), boundaryEq);
const impossibleEq="y''+y=0,y(0)=0,y(pi)=1";
const impossible=tidy({...family('C1*cos(x)+C2*sin(x)'),particular_solution:{latex:'',how_many:'none',y_of_x:null}},impossibleEq);
expect('no-solution certificate survives read-back and the server rank test',
  [impossible.particular_solution.how_many,checkOnServer(impossibleEq,impossible).howMany], ['none','none']);
expect('numbered constants and particular formula survive read-back', [cleaned.general_solution.y_of_x_and_C, cleaned.particular_solution.y_of_x], [right, particular]);
const tangentEq="y''=4*y*y'";
const casesOf=(...more)=>tidy({...family('C1*tan(2*C1*x+C2)'),singular_solutions:more.map(y_of_x=>({latex:'',y_of_x,explanation:''}))},tangentEq);
expect('every case of a nonlinear family keeps its own constants',casesOf('-C1*tanh(2*C1*x+C2)','C1','C3*x').singular_solutions.map(c=>c.y_of_x),['-C1*tanh(2*C1*x+C2)','C1',null]);
expect('where tanh is flat, rounding is no mistake',checkOnServer(tangentEq,casesOf('-1/(2*x+C2)','-C1*tanh(2*C1*x+C2)','-C1/tanh(2*C1*x+C2)','C1')).status,'verified');
expect('a slightly wrong tanh still is one',checkOnServer(tangentEq,casesOf('-C1*tanh(2.0001*C1*x+C2)')).status,'mismatch');
expect('a power 1/3 is the real root on both sides of zero',checkOnServer("y*y''+2*(y')^2=0",tidy(family('(C1*x+C2)^(1/3)'),"y*y''+2*(y')^2=0")).status,'verified');
expect('out-of-range integration constant is removed', tidy(family('C3*cos(x)', particular), boundaryEq).general_solution.y_of_x_and_C, null);
const [resonantEq, resonantGeneral, , remaining] = resonantEndpoints;
const boundaryFamily = tidy(family(resonantGeneral, remaining), resonantEq);
expect('a free boundary constant survives cleaning and both endpoints are checked',
  [boundaryFamily.particular_solution.y_of_x, checkOnServer(resonantEq, boundaryFamily, []).conditionsChecked], [remaining, 2]);
const latex = 'y=C_1+C_2 x\\pm x^2';
const branchEquation = "(y'')^2=4";
const twoBranches = tidy({ ...family('C1+C2*x+x^2'), final_answer: { latex, remark: '' } }, branchEquation);
expect('the textbook answer retains both signs while the checker receives an explicit branch',
  [twoBranches.final_answer.latex, twoBranches.general_solution.y_of_x_and_C, checkOnServer(branchEquation, twoBranches, []).status],
  [latex, 'C1+C2*x+x^2', 'verified']);
const cubicEquation = "(3*y^2+1)*y''+6*y*(y')^2=0";
const cubicAnswer = 'y^3+y=C_1 x+C_2';
const cubicRoot = '2/sqrt(3)*sinh(asinh(3*sqrt(3)*(C1*x+C2)/2)/3)';
const implicit = tidy({ ...family(cubicRoot), final_answer: { latex: cubicAnswer, remark: '' } }, cubicEquation);
expect('a short implicit textbook answer survives checking its explicit real root',
  [implicit.final_answer.latex, checkOnServer(cubicEquation, implicit, []).status], [cubicAnswer, 'verified']);
for (const [eq, good, bad, p] of higherCases) {
  expect('server checks the higher-order family and counterexample for ' + eq,
    [checkOnServer(eq, family(good,p), []).status, checkOnServer(eq, family(bad,p), []).status], ['verified', 'mismatch']);
}
expect('server catches a different equation', checkOnServer(boundaryEq, { ...cleaned, equation_as_program: "y''+y=0" }, []).status, 'mismatch');
expect('an unread higher-order term cannot be verified using the author replacement', checkOnServer("y''=erf(x)", {
  ...cleaned, equation_as_program: "y''+4y=0",
}, []).status, 'unverified');
fake.close();
out(failed ? '\nFAILED: ' + failed : '\nALL PASS');
process.exit(failed ? 1 : 0);
