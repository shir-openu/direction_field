// node test/flow.test.mjs
// The endpoint with BOTH models, called the way Vercel calls it, against stand-ins for OpenAI
// and for Anthropic that run on this computer: no key, no network, no cost.
//
// The stand-ins answer in the shapes that the real services gave on 2026-12-28 (one real
// solution by gpt-6.2-astra, one real second opinion and one real solution by
// claude-opus-5-5, through this very code).
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROLE = process.argv[2] || '';
let failed = 0;
const out = (s) => process.stdout.write(s + '\n');
function expect(name, got, want) {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  out((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got)));
}
const logged = [];
console.log = (...a) => logged.push(a.join(' '));
console.error = (...a) => logged.push(a.join(' '));
const events = (name) => logged.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l && l.event === name);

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
const from = (ip) => ({ 'x-forwarded-for': ip });

/* ------------------------------------------------------------------ what the models hand in */
const GOOD = {
  equation_latex: "y' = y", understood: '', classification: 'Linear.', method: 'Separation.',
  steps: [{ text: 'Separate.', math: 'y = Ce^{x}' }], has_closed_form: true,
  final_answer: { latex: 'y = Ce^{x}', remark: '' },
  general_solution: { C_of_x_and_y: 'y*exp(-x)', y_of_x_and_C: 'C*exp(x)' },
  check_substitution: [], check_numeric: [], domain: 'All.', irreversible_steps: 'None.', existence_uniqueness: 'Everywhere.',
  singular_solutions: [], notes: '', self_assessment: { confidence: 'high', hard: false, reason: '' },
};
const WRONG = { ...GOOD, final_answer: { latex: 'y = Ce^{2x}', remark: '' }, general_solution: { C_of_x_and_y: 'y*exp(-2*x)', y_of_x_and_C: 'C*exp(2*x)' } };
const HARD = { ...GOOD, self_assessment: { confidence: 'high', hard: true, reason: 'A singular solution is easy to lose here.' } };
const UNSURE = { ...GOOD, self_assessment: { confidence: 'medium', hard: false, reason: 'The domain.' } };
const FROM_CLAUDE = { ...GOOD, notes: 'written by Claude' };

/* ------------------------------------------------------------------ the two stand-ins */
const seen = [];
const openai = { mode: 'ok', next: [], store: new Map(), n: 0 };
const claude = { mode: 'ok', next: [], store: new Map(), n: 0, agents: [], environments: [] };
const answer = (text) => [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }];
const USAGE = { input_tokens: 1500, input_tokens_details: { cached_tokens: 1000 }, output_tokens: 12000, output_tokens_details: { reasoning_tokens: 9000 } };   // $0.48

async function start() {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url, 'http://x'), body = raw ? JSON.parse(raw) : null;
    seen.push({ method: req.method, path: url.pathname, body, key: req.headers.authorization || req.headers['x-api-key'], beta: req.headers['anthropic-beta'] || '' });
    let m;
    /* ---- OpenAI ---- */
    if (req.method === 'POST' && url.pathname === '/v1/responses') {
      if (openai.mode === 'no tokens') return json(429, { error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', param: null, code: 'insufficient_quota' } });
      if (openai.mode === 'bad key') return json(401, { error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', param: null, code: 'invalid_api_key' } });
      if (openai.mode === 'refuses max' && body.reasoning.effort === 'max') return json(400, { error: { message: 'This value is not supported with this model.', type: 'invalid_request_error', param: 'reasoning.effort', code: 'unsupported_value' } });
      const id = 'resp_' + String(++openai.n).padStart(4, '0');
      const r = { id, object: 'response', model: body.model, status: 'in_progress', output: [], metadata: body.metadata };
      openai.store.set(id, r);
      return json(200, r);
    }
    if ((m = /^\/v1\/responses\/([^/]+)\/cancel$/.exec(url.pathname))) { const r = openai.store.get(m[1]); r.status = 'cancelled'; return json(200, r); }
    if (req.method === 'GET' && (m = /^\/v1\/responses\/([^/]+)$/.exec(url.pathname))) {
      return openai.store.has(m[1]) ? json(200, openai.store.get(m[1])) : json(404, { error: { message: 'Response not found.', type: 'invalid_request_error', param: null, code: 'not_found' } });
    }
    /* ---- Anthropic ---- */
    if (claude.mode === 'no credit' && req.method === 'POST' && url.pathname === '/v1/sessions') return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
    if (url.pathname === '/v1/environments' || url.pathname === '/v1/agents') {
      const list = url.pathname.endsWith('agents') ? claude.agents : claude.environments;
      if (req.method === 'GET') return json(200, { data: list, next_page: null });
      const made = { id: (list === claude.agents ? 'agent_' : 'env_') + (list.length + 1), archived_at: null, ...body };
      list.push(made);
      return json(200, made);
    }
    if (url.pathname === '/v1/sessions' && req.method === 'POST') {
      const id = 'sesn_' + String(++claude.n).padStart(4, '0');
      const s = { id, type: 'session', status: 'running', metadata: body.metadata, agent: { id: body.agent, model: claude.agents.find((a) => a.id === body.agent)?.model }, usage: { list_cost: { amount: '0', currency: 'USD' } }, events: [{ type: 'user.message' }], sent: body };
      claude.store.set(id, s);
      return json(200, s);
    }
    if ((m = /^\/v1\/sessions\/([^/]+)\/events$/.exec(url.pathname))) {
      const s = claude.store.get(m[1]);
      if (req.method === 'GET') return json(200, { data: s.events, next_page: null });
      if (body.events[0].type === 'user.interrupt') { s.status = 'idle'; s.interrupted = true; s.events.push({ type: 'session.status_idle', stop_reason: { type: 'end_turn' } }); }
      return json(200, { data: [] });
    }
    if ((m = /^\/v1\/sessions\/([^/]+)$/.exec(url.pathname))) {
      return claude.store.has(m[1]) ? json(200, claude.store.get(m[1])) : json(404, { type: 'error', error: { type: 'not_found_error', message: 'Session not found.' } });
    }
    return json(404, { error: { message: 'no such place: ' + url.pathname } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server;
}
// The model finishes its work.
function astraHandsIn(id, solution, more = {}) { Object.assign(openai.store.get(id), { status: 'completed', output: answer(JSON.stringify(solution)), usage: USAGE }, more); }
function claudeHandsIn(id, tool, input, cents = '46') {
  const s = claude.store.get(id);
  s.status = 'idle';
  s.usage = { input_tokens: 6, output_tokens: 16821, active_seconds: 136.5, list_cost: { amount: cents, currency: 'USD' } };
  if (tool) s.events.push({ type: 'agent.custom_tool_use', id: 'evt', name: tool, input });
  s.events.push({ type: 'session.status_idle', stop_reason: { type: tool ? 'requires_action' : (input || 'end_turn') } });
}
const calls = (method, path) => seen.filter((r) => r.method === method && (path instanceof RegExp ? path.test(r.path) : r.path === path));
const ledgerDay = async () => { const { readDay, today, sums } = await import('../api/_ledger.js'); const d = await readDay(today()); return { jobs: d.jobs, ...sums(d) }; };

// A child is started WITH settings of its own; only the first process clears what this computer has.
process.env.SOLUTIONS_KEPT = 'off';     // every question goes to a model here; what is kept: access.test.mjs
if (!ROLE) for (const k of ['SOLUTION_MODEL', 'SOLUTION_EFFORT', 'SOLUTION_MAX_OUTPUT_TOKENS', 'SOLUTION_ACCESS', 'VERCEL_ENV', 'CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_MAX_USD', 'BLOB_READ_WRITE_TOKEN', 'BLOB_STORE_ID', 'SPENDING_KEY']) delete process.env[k];
process.env.SOLUTION_ACCESS = 'free';    // who pays: access.test.mjs
const server = await start();
const at = 'http://127.0.0.1:' + server.address().port;
process.env.OPENAI_BASE_URL = at + '/v1';
process.env.ANTHROPIC_BASE_URL = at;

/* =================================================================== a child with other settings */
if (ROLE === 'limits') {
  // DAILY limits and the ceiling in dollars, with the settings of the environment.
  process.env.OPENAI_API_KEY = 'test-key'; process.env.ANTHROPIC_API_KEY = 'test-claude';
  const { default: handler } = await import('../api/full-solution.js');
  const codes = [];
  for (let i = 0; i < 6; i++) { const r = await call(handler, { body: { equation: 'y' }, headers: from('4.4.4.' + (process.env.SAME_IP ? 1 : i)) }); codes.push(r.status + (r.body.error ? ' ' + r.body.error : '')); }
  const day = await ledgerDay();
  out(JSON.stringify({ codes, started: openai.n, total: day.total_usd, solutions: day.solutions }));
  process.exit(0);
}
if (ROLE === 'burst') {
  // Many at the same moment: the account decides, and those who come too late are stopped.
  process.env.OPENAI_API_KEY = 'test-key'; process.env.ANTHROPIC_API_KEY = 'test-claude';
  const { default: handler } = await import('../api/full-solution.js');
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => call(handler, { body: { equation: 'y' }, headers: from('4.4.5.' + i) })));
  const day = await ledgerDay();
  out(JSON.stringify({ given: rs.filter((r) => r.status === 202).length, refused: rs.filter((r) => r.status === 429).length, other: rs.filter((r) => ![202, 429].includes(r.status)).map((r) => r.status + JSON.stringify(r.body)), started: openai.n, cancelled: [...openai.store.values()].filter((r) => r.status === 'cancelled').length, solutions: day.solutions }));
  process.exit(0);
}
if (ROLE === 'settings') {
  process.env.OPENAI_API_KEY = 'test-key'; process.env.ANTHROPIC_API_KEY = 'test-claude';
  const { default: handler } = await import('../api/full-solution.js');
  await call(handler, { body: { equation: 'y' }, headers: from('9.9.9.9') });
  openai.mode = 'no tokens';
  await call(handler, { body: { equation: 'y' }, headers: from('9.9.9.8') });
  const a = calls('POST', '/v1/responses')[0].body, g = claude.agents[0], s = calls('POST', '/v1/sessions')[0].body;
  out(JSON.stringify([a.model, a.reasoning.effort, a.max_output_tokens, g.model, s.budget.max_list_cost.amount]));
  process.exit(0);
}
async function child(role, env) {
  const c = spawn(process.execPath, [fileURLToPath(import.meta.url), role], { env: { ...process.env, ...env } });
  let text = '', err = '';
  c.stdout.on('data', (d) => { text += d; }); c.stderr.on('data', (d) => { err += d; });
  await new Promise((r) => c.on('close', r));
  try { return JSON.parse(text.trim().split('\n').pop()); } catch { return 'child failed: ' + text + err; }
}

/* =================================================================== 1. no key at all */
delete process.env.OPENAI_API_KEY; delete process.env.ANTHROPIC_API_KEY;
process.env.SPENDING_KEY = 'the-spending-key';
const { default: handler } = await import('../api/full-solution.js');
const { default: spending } = await import('../api/spending.js');
const ask = (equation, ip, points) => call(handler, { body: { equation, points }, headers: from(ip) });
const get = async (id) => (await call(handler, { method: 'GET', query: { id } })).body;
if (ROLE === 'higher-gaps') {
  process.env.OPENAI_API_KEY='test-key'; process.env.ANTHROPIC_API_KEY='test-claude';
  const {ordinaryAiry,seriesAnswer}=await import('./series-cases.mjs');
  const payload={...GOOD,...seriesAnswer(ordinaryAiry),equation_as_program:ordinaryAiry.equation};
  const good=await ask(ordinaryAiry.equation,'7.9.0.1');
  astraHandsIn(good.body.id,payload);
  const accepted=await get(good.body.id);
  const bad=await ask(ordinaryAiry.equation,'7.9.0.2');
  astraHandsIn(bad.body.id,{...payload,...seriesAnswer(ordinaryAiry,{basis:0,power:6})});
  const review=await get(bad.body.id);
  claudeHandsIn(review.id.split('~')[1],'approve_solution',{how_checked:'Fixture agreement.'});
  const rejected=await get(review.id);
  const impossible=await ask("y''+y=0,y(0)=0,y(pi)=1",'7.9.0.3');
  astraHandsIn(impossible.body.id,{...GOOD,equation_as_program:"y''+y=0",general_solution:{y_of_x_and_C:'C1*cos(x)+C2*sin(x)'},
    particular_solution:{how_many:'none',y_of_x:null,latex:''}});
  const none=await get(impossible.body.id);
  const repair=await ask(ordinaryAiry.equation,'7.9.0.4');
  astraHandsIn(repair.body.id,{...payload,...seriesAnswer(ordinaryAiry,{basis:1,power:4})});
  const next=await get(repair.body.id);
  claudeHandsIn(next.id.split('~')[1],'submit_solution',payload);
  const corrected=await get(next.id);
  out(JSON.stringify([accepted.status,rejected.status,none.status,corrected.by,corrected.solution?.general_solution.series?.through_power]));
  process.exit(0);
}
let r = await ask('y', '1.0.0.1');
expect('no key at all: not switched on (503), and nobody is called', [r.status, /not switched on/.test(r.body.error), seen.length], [503, true, 0]);
process.env.OPENAI_API_KEY = 'test-key'; process.env.ANTHROPIC_API_KEY = 'test-claude';

/* =================================================================== 2. Astra alone */
r = await ask('y', '1.0.0.1', [[0, 1], [1, 2]]);
expect('a start: Astra works', [r.status, r.body], [202, { id: 'resp_0001', status: 'working', stage: 'astra' }]);
expect('   the question and the day are kept with the work', [openai.store.get('resp_0001').metadata.equation, JSON.parse(openai.store.get('resp_0001').metadata.points), /^\d{4}-\d\d-\d\d$/.test(openai.store.get('resp_0001').metadata.day)], ['y', [[0, 1], [1, 2]], true]);
expect('   the highest possible cost is already in the account ($1.64)', (await ledgerDay()).total_usd, 1.64);
expect('   while it works: working, Astra', await get('resp_0001'), { status: 'working', id: 'resp_0001', stage: 'astra' });
astraHandsIn('resp_0001', GOOD);
r = await get('resp_0001');
expect('right, sure and not hard: done, by Astra, nobody else is asked', [r.status, r.by, r.second, r.solution.final_answer.latex, claude.n], ['done', 'astra', null, 'y = Ce^{x}', 0]);
expect('   what Astra thinks of its own work stays here', 'self_assessment' in r.solution, false);
expect('   the true cost replaces the highest one ($0.48)', (await ledgerDay()).total_usd, 0.48);
expect('   and is in the log', events('solution').at(-1), (l) => l.cost_usd === 0.48 && l.by === 'astra' && l.numeric === 'verified');
expect('   no price goes to the student', JSON.stringify(r).includes('cost'), false);
expect('   asked again: the same answer', (await get('resp_0001')).status, 'done');

/* =================================================================== 3. reasons to ask Claude */
process.env.SECOND_OPINION_WHEN_HARD = 'on';
async function toClaude(name, solution, ip) {
  const s = await ask('y', ip, [[0, 1]]);
  astraHandsIn(s.body.id, solution);
  const g = await get(s.body.id);
  const n = String(claude.n).padStart(4, '0');
  expect(name + ': Claude is asked', [g.status, g.id, g.stage], ['working', s.body.id + '~sesn_' + n, 'claude_checks']);
  return g.id;
}
let id = await toClaude('the numbers do not agree', WRONG, '1.0.0.2');
let sent = calls('POST', '/v1/sessions').at(-1).body, asked = JSON.parse(sent.initial_events[0].content[0].text);
expect('   it gets the equation, the points, the solution and the reason', [asked.equation, asked.points, asked.other_solution.final_answer.latex, /Runge-Kutta/.test(asked.why_you_are_asked)], ['y', [[0, 1]], 'y = Ce^{2x}', true]);
expect('   with a budget of $3 and marked as ours', [sent.budget, sent.metadata.app, sent.metadata.task], [{ type: 'limit', max_list_cost: { amount: '300', currency: 'USD' } }, 'direction_field', 'review']);
expect('   the agent: Opus 5.5, effort max, two tools of its own and nothing else', [claude.agents.length, claude.agents[0].model, claude.agents[0].tools.map((t) => t.type + ' ' + t.name)], [1, { id: 'claude-opus-5-5', effort: 'max' }, ['custom submit_solution', 'custom approve_solution']]);
expect('   both keys travel only to their owners', [calls('POST', '/v1/responses').every((c) => c.key === 'Bearer test-key'), calls('POST', '/v1/sessions').every((c) => c.key === 'Bearer test-claude' || c.key === 'test-claude')], [true, true]);
const [g1, g2] = await Promise.all([get(id.split('~')[0]), get(id.split('~')[0])]);
expect('   asked again with the old id: the same Claude, not a second one', [g1.id, g2.id, claude.n], [id, id, 1]);
expect('   while Claude works', await get(id), { status: 'working', id, stage: 'claude_checks' });
claudeHandsIn('sesn_0001', 'submit_solution', FROM_CLAUDE);
r = await get(id);
expect('Claude corrects it: done, by Claude', [r.status, r.by, r.second, r.solution.notes, r.model, r.first_model], ['done', 'claude', { result: 'corrected' }, 'written by Claude', 'claude-opus-5-5', 'gpt-6.2-astra']);
let day = await ledgerDay();
expect('   both costs are in the account: 0.48 + 0.48 + 0.46', [day.astra_usd, day.claude_usd, day.total_usd, day.not_final_usd], [0.96, 0.46, 1.42, 0]);

id = await toClaude('a hard exercise', HARD, '1.0.0.3');
expect('   the reason Astra gave is passed on', /singular solution is easy to lose/.test(JSON.parse(calls('POST', '/v1/sessions').at(-1).body.initial_events[0].content[0].text).why_you_are_asked), true);
claudeHandsIn('sesn_0002', 'approve_solution', { how_checked: 'Solved it again.' });
r = await get(id);
expect('Claude approves: done, by Astra, confirmed', [r.status, r.by, r.second, r.solution.final_answer.latex, r.second_model], ['done', 'astra', { result: 'approved' }, 'y = Ce^{x}', 'claude-opus-5-5']);

id = await toClaude('Astra is not certain', UNSURE, '1.0.0.4');
claudeHandsIn('sesn_0003', 'submit_solution', WRONG);
r = await get(id);
expect('Claude "corrects" a solution that the numbers confirm, with one they refute: Astra\'s is kept', [r.by, r.second, r.solution.final_answer.latex], ['astra', { result: 'missing' }, 'y = Ce^{x}']);

id = await toClaude('no closed form', { ...GOOD, has_closed_form: false, general_solution: { C_of_x_and_y: null, y_of_x_and_C: null } }, '1.0.0.5');
claudeHandsIn('sesn_0004', null, 'budget_reached');
r = await get(id);
expect('no formula for the numbers, and Claude reaches its budget without an answer: nobody checked it, so it is not given', [r.status, 'solution' in r, /none is shown/.test(r.error)], ['failed', false, true]);
id = await toClaude('a hard exercise that the numbers confirm', HARD, '1.0.0.51');
claudeHandsIn(id.split('~')[1], null, 'budget_reached');
r = await get(id);
expect('   but a solution that the numbers confirm is given, and it is said that the second opinion is missing', [r.status, r.by, r.second], ['done', 'astra', { result: 'missing' }]);

process.env.SECOND_OPINION_WHEN_HARD = '';
r = await ask('y', '1.0.0.52', [[0, 1]]);
const easy = claude.n;
astraHandsIn(r.body.id, HARD);
r = await get(r.body.id);
expect('a hard exercise, but the numbers confirm it and its author is certain: given at once', [r.status, r.by, r.second, claude.n - easy], ['done', 'astra', null, 0]);
process.env.SECOND_OPINION_WHEN_HARD = 'on';

/* =================================================================== 4. Claude takes over */
openai.mode = 'no tokens';
r = await ask('y', '1.0.0.6', [[0, 1]]);
expect('Astra has no tokens: Claude solves, at once', [r.status, r.body], [202, { id: '~sesn_0006', status: 'working', stage: 'claude_solves' }]);
expect('   it is given the equation and the points alone', JSON.parse(calls('POST', '/v1/sessions').at(-1).body.initial_events[0].content[0].text), { equation: 'y', read_as: "y' = y", points: [[0, 1]] });
expect('   and it is in the log', events('claude_takes_over').length, 1);
expect('   while it works', await get('~sesn_0006'), { status: 'working', id: '~sesn_0006', stage: 'claude_solves' });
claudeHandsIn('sesn_0006', 'submit_solution', FROM_CLAUDE, '71');
r = await get('~sesn_0006');
expect('   done, by Claude alone', [r.status, r.by, r.second, r.solution.notes], ['done', 'claude', null, 'written by Claude']);
expect('   its cost is in the account', Object.values((await ledgerDay()).jobs).at(-1).claude, (c) => c.usd === 0.71 && c.done === 1);
openai.mode = 'bad key';
expect('Astra\'s key is refused: Claude solves', (await ask('y', '1.0.0.7')).body.stage, 'claude_solves');
openai.mode = 'ok';
r = await ask('y', '1.0.0.8');
Object.assign(openai.store.get(r.body.id), { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { ...USAGE, output_tokens: 40000 } });
r = await get(r.body.id);
expect('Astra stops in the middle: Claude solves from the beginning', [r.status, r.stage, calls('POST', '/v1/sessions').at(-1).body.metadata.task], ['working', 'claude_solves', 'solve']);
claudeHandsIn(r.id.split('~')[1], 'submit_solution', FROM_CLAUDE);
expect('   and its solution is given', [(await get(r.id)).by, (await get(r.id)).second], ['claude', null]);

openai.mode = 'no tokens'; claude.mode = 'no credit';
r = await ask('y', '1.0.0.9');
expect('neither can work: the student is told that the service is resting (503)', [r.status, /resting/.test(r.body.error)], [503, true]);
openai.mode = 'ok';
r = await ask('y', '1.0.0.9');
astraHandsIn(r.body.id, HARD);
r = await get(r.body.id);
expect('Claude cannot be asked: Astra\'s solution is given, with its label', [r.status, r.by, r.second], ['done', 'astra', { result: 'missing' }]);
claude.mode = 'ok';

/* =================================================================== 5. what comes from outside */
r = await ask('y', '1.0.1.1');
astraHandsIn(r.body.id, { ...GOOD, general_solution: { C_of_x_and_y: 'alert(1)', y_of_x_and_C: 'fetch("http://x")' }, singular_solutions: [{ latex: 'y=0', y_of_x: 'constructor', explanation: '<img src=x onerror=alert(1)>' }] });
r = await get(r.body.id);
claudeHandsIn(r.id.split('~')[1], 'submit_solution', { ...GOOD, general_solution: { C_of_x_and_y: 'process.exit(1)', y_of_x_and_C: 'C*exp(x)' } });
r = await get(r.id);
expect('formulas that are not arithmetic leave neither Astra nor Claude', [r.by, r.solution.general_solution], ['claude', { C_of_x_and_y: null, y_of_x_and_C: 'C*exp(x)' }]);
for (const bad of ['', '~', 'resp_1', '../../etc/passwd', 'resp_0001~', 'resp_0001~resp_0002', 'sesn_0001', 'resp_0001~sesn_0001~sesn_0002']) {
  expect('not an id (400): "' + bad + '"', (await call(handler, { method: 'GET', query: { id: bad } })).status, 400);
}
openai.store.set('resp_foreign', { id: 'resp_foreign', object: 'response', status: 'completed', output: answer(JSON.stringify(GOOD)), metadata: { app: 'another' } });
claude.store.set('sesn_foreign', { id: 'sesn_foreign', status: 'idle', metadata: {}, usage: {}, events: [{ type: 'agent.custom_tool_use', name: 'submit_solution', input: GOOD }] });
expect('work that this endpoint did not start is not read out', [(await get('resp_foreign')).status, (await get('~sesn_foreign')).status, (await get('resp_nowhere')).status, (await get('~sesn_nowhere')).status], ['failed', 'failed', 'failed', 'failed']);
expect('no address is written down anywhere', [JSON.stringify((await ledgerDay()).jobs).includes('1.0.0.'), logged.some((l) => l.includes('1.0.0.'))], [false, false]);

/* =================================================================== 6. the account, for the owner */
const money = (key) => call(spending, { method: 'GET', headers: key ? { authorization: 'Bearer ' + key } : {} });
expect('the account without the key, and with a wrong one: 404', [(await money()).status, (await money('wrong')).status], [404, 404]);
day = await ledgerDay();
r = await money('the-spending-key');
expect('with the key: the sums of the day', [r.status, r.body.limit_usd, r.body.total_usd, r.body.solutions], [200, 50, day.total_usd, day.solutions]);
r = await ask('y', '1.0.1.2');
astraHandsIn(r.body.id, GOOD);
const { changeDay, today } = await import('../api/_ledger.js');
await changeDay(today(), (d) => { d.jobs[r.body.id].at = new Date(Date.now() - 10 * 60 * 1000).toISOString(); });
const open = (await ledgerDay()).not_final_usd;
r = await money('the-spending-key');
expect('a page that was closed too early: asking for the account settles its solution', [open - r.body.not_final_usd > 1.6, r.body.total_usd < day.total_usd + 0.5], [true, true]);
r = await ask('y', '1.0.1.3');
const left = r.body.id, before = claude.n;
astraHandsIn(left, HARD);
await changeDay(today(), (d) => { d.jobs[left].at = new Date(Date.now() - 10 * 60 * 1000).toISOString(); });
r = await money('the-spending-key');
expect('   a hard one that nobody waits for: its cost is noted, Claude is not started', [(await ledgerDay()).jobs[left].astra, claude.n - before], [{ usd: 0.48, done: 1 }, 0]);
r = await get(left);
expect('   and when the student comes back after all, Claude is asked', [r.stage, claude.n - before], ['claude_checks', 1]);

/* =================================================================== 7. a reader reports a problem */
const { default: report } = await import('../api/report.js');
const tell = (body, ip, headers = {}) => call(report, { body, headers: { ...from(ip), ...headers } });
const told = async () => (await money('the-spending-key')).body.reports;
expect('nothing was reported so far', await told(), []);
process.env.APP_TOKEN = 'the-app';
const sums0 = JSON.stringify({ ...(await money('the-spending-key')).body, reports: 0 });
expect('a report is taken', await tell({ equation: "y' = y", text: ' Step 2 is wrong.\n Look at the sign.\u0007 ' }, '2.0.0.1', { 'x-direction-field-app': 'the-app' }), (v) => v.status === 200 && v.body.ok === true);
expect('   without any words as well', (await tell({ equation: "y' = x" }, '2.0.0.2')).status, 200);
expect('   the owner reads the equation, the words, and whether it came from the app', (await told()).map(({ at, ...o }) => [o, Date.now() - Date.parse(at) < 60000]), [
  [{ app: true, equation: "y' = y", text: 'Step 2 is wrong.\n Look at the sign.' }, true], [{ app: false, equation: "y' = x", text: '' }, true]]);
expect('   and the money of the day has not moved', JSON.stringify({ ...(await money('the-spending-key')).body, reports: 0 }), sums0);
expect('   a very long one is cut', [(await tell({ equation: 'y'.repeat(9000), text: 'w'.repeat(9000) }, '2.0.0.3')).status, (await told()).at(-1).equation.length, (await told()).at(-1).text.length], [200, 300, 1000]);
expect('   without an equation, or in another way: refused', [(await tell({ text: 'x' }, '2.0.0.4')).status, (await tell({ equation: ['y'] }, '2.0.0.4')).status, (await call(report, { method: 'GET' })).status, (await call(report, { method: 'OPTIONS' })).status], [400, 400, 405, 200]);
const many = []; for (let i = 0; i < 6; i++) many.push((await tell({ equation: 'y' }, '2.0.0.5')).status);
expect('   five a day from one address', many, [200, 200, 200, 200, 200, 429]);
const crowd = await Promise.all(Array.from({ length: 50 }, (_, i) => tell({ equation: 'y' }, '2.0.1.' + i)));
expect('   forty a day from everybody', [(await told()).length, crowd.filter((c) => c.status === 200).length, /tomorrow/.test(crowd.at(-1).body.error)], [40, 32, true]);
expect('   and no address is written down', [JSON.stringify(await ledgerDay()).includes('2.0.'), logged.some((l) => l.includes('2.0.'))], [false, false]);

/* =================================================================== 8. the ceilings, and the settings in Vercel */
const [perIp, all, dollars, burst, settings] = await Promise.all([
  child('limits', { SAME_IP: '1' }),
  child('limits', { SOLUTION_DAILY_LIMIT: '2' }),
  child('limits', { DAILY_USD_LIMIT: '5' }),
  child('burst', { SOLUTION_DAILY_LIMIT: '4' }),
  child('settings', { SOLUTION_MODEL: 'gpt-6.3-astra', SOLUTION_EFFORT: 'high', SOLUTION_MAX_OUTPUT_TOKENS: '9000', CLAUDE_MODEL: 'claude-opus-5-6', CLAUDE_EFFORT: 'xhigh', CLAUDE_MAX_USD: '1.5' }),
]);
expect('one address: three a day, then come back tomorrow', [perIp.started, perIp.solutions, perIp.codes?.map((c) => c.slice(0, 3)), /From your internet connection 3 solutions/.test(perIp.codes?.[3])], [3, 3, ['202', '202', '202', '429', '429', '429'], true]);
expect('everybody together: SOLUTION_DAILY_LIMIT', [all.started, all.codes?.map((c) => c.slice(0, 3)), /have been given out/.test(all.codes?.[2])], [2, ['202', '202', '429', '429', '429', '429'], true]);
expect('the ceiling in dollars holds BEFORE the money is spent: $5 allows three at $1.64', [dollars.started, dollars.total, dollars.codes?.map((c) => c.slice(0, 3))], [3, 4.92, ['202', '202', '202', '429', '429', '429']]);
expect('twelve at the same moment with four allowed: four are given, the others are stopped', [burst.given, burst.refused, burst.other, burst.solutions, burst.started - burst.cancelled], [4, 8, [], 4, 4]);
expect('model, effort and ceilings of both can be changed in Vercel without touching the code', settings, ['gpt-6.3-astra', 'high', 9000, { id: 'claude-opus-5-6', effort: 'xhigh' }, '150']);

const { cases: highCases, family } = await import('./higher-cases.mjs');
const [highEq, formula, wrongFormula, particular] = highCases[13];
const highGood = { ...GOOD, ...family(formula, particular), equation_as_program: "y''+4*y=0", equation_latex: "y''+4y=0" };
openai.mode = claude.mode = 'ok';
delete process.env.SECOND_OPINION_WHEN_HARD;
const reviewsBefore = claude.n;
r = await ask(highEq, '7.0.0.1', [[0,9]]);
astraHandsIn(r.body.id, { ...highGood, self_assessment: HARD.self_assessment });
const quickAnswer = await get(r.body.id);
expect('hard alone adds no reviewer to a verified higher-order solution',
  [quickAnswer.by, quickAnswer.solution?.particular_solution?.y_of_x, claude.n - reviewsBefore], ['astra', particular, 0]);
expect('a verified series and an inconsistent boundary problem pass; approval cannot release a wrong coefficient',
  await child('higher-gaps',{}),['done','failed','done','claude',6]);
r = await ask(highEq, '7.0.0.2');
astraHandsIn(r.body.id, { ...highGood, general_solution: family(wrongFormula).general_solution });
const review = await get(r.body.id);
const spec = calls('POST', '/v1/agents').at(-1).body;
expect('higher-order reviewer receives separate instructions and submission schema',
  [review.stage, spec.system.includes('ordinary differential equation of order n'), spec.tools[0].input_schema.required.includes('particular_solution')], ['claude_checks', true, true]);
claudeHandsIn(review.id.split('~')[1], 'submit_solution', highGood);
expect('corrected higher-order result survives the reviewer path', (await get(review.id)).by, 'claude');
r = await ask(highEq, '7.0.0.3');
astraHandsIn(r.body.id, { ...highGood, general_solution: { y_of_x_and_C: '(C1+C2)*cos(2*x)' } });
const unverified = await get(r.body.id);
claudeHandsIn(unverified.id.split('~')[1], 'approve_solution', { how_checked: 'Fixture approval.' });
expect('agreement cannot release a rank-deficient higher-order answer', (await get(unverified.id)).status, 'failed');
r = await ask(highEq, '7.0.0.5');
astraHandsIn(r.body.id, { ...highGood, self_assessment: UNSURE.self_assessment });
const rankReview = await get(r.body.id);
claudeHandsIn(rankReview.id.split('~')[1], 'submit_solution', { ...highGood, general_solution: { y_of_x_and_C: '(C1+C2)*cos(2*x)' } });
expect('a rank-deficient correction cannot displace a verified higher-order solution', (await get(rankReview.id)).by, 'astra');
openai.mode = 'no tokens';
r = await ask(highEq, '7.0.0.4', [[0,99]]);
expect('higher-order stand-in solver receives only the typed conditions',
  JSON.parse(calls('POST', '/v1/sessions').at(-1).body.initial_events[0].content[0].text).conditions.length, 2);
claudeHandsIn(r.body.id.split('~')[1], 'submit_solution', highGood);
expect('the stand-in can solve an order-two equation from scratch', (await get(r.body.id)).status, 'done');
process.env.SOLUTIONS_KEPT = 'on';
const { nameOfQuestion, keepSolved, findSolved } = await import('../api/_solved.js');
expect('symbolic and explicitly specialized solutions have separate cache entries', nameOfQuestion("y''+a*y=0") !== nameOfQuestion("y''+a*y=0,a=2"), true);
expect('variable-coefficient series refresh while simple exact answers retain their former key',
  [nameOfQuestion("y''+x*y=0").includes('~v2~'),nameOfQuestion("y''+4*y=0").includes('~v2~')],[true,false]);
await keepSolved("y''+4y=0", { status: 'done', id: 'fixture', solution: highGood });
expect('the cached family cannot stand in for a boundary solution', await findSolved(highEq), null);
const reordered = "d2y/dx2+4y=0, y(pi/4)=1, y(0)=0";
expect('cache identity tolerates reordered boundary data', nameOfQuestion(reordered), nameOfQuestion(highEq));
expect('different derivative data have their own cache key', nameOfQuestion(highEq) !== nameOfQuestion(highEq.replace('y(0)', "y'(0)")), true);
expect('different parameter values have their own cache key', nameOfQuestion("y''+a*y=0,a=1") !== nameOfQuestion("y''+a*y=0,a=2"), true);
server.close();
out(failed ? '\nFAILED: ' + failed : '\nALL PASS');
process.exit(failed ? 1 : 0);
