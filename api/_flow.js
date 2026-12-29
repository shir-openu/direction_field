// Who works on a solution, and in which order.
//
// Astra is the default, and quick (SOLUTION_EFFORT=medium in Vercel since 2026-12-29: 16 of 16
// exercises right, about 8 cents and half a minute each; at max it was 60 cents and minutes).
// When the numbers do not confirm its solution, or it is not certain, Claude is asked, at max. A
// hard exercise alone is a reason only with SECOND_OPINION_WHEN_HARD=on. When Astra cannot work - no tokens left, or it does
// not answer - Claude takes over at once. Both together never pass the day's ceiling.
//
//   begin(question, who)   -> { id, stage }  or  { refused: 'ip' | 'all' | 'money' | 'closed' | 'tried' }
//                             who: a mark of the address, or PAID (api/_ledger.js)
//   look(id)               -> { status: 'working', id, stage }
//                             { status: 'done', id, solution, by, second }
//                             { status: 'failed', reason }      not_checked: there is a solution,
//                                                               but no check confirmed it
//
// The id the page holds says where the work is:
//   resp_...            Astra is solving
//   resp_...~sesn_...   Astra has finished (or failed) and Claude is working
//   ~sesn_...           Claude alone, from the beginning
// It can change while the work goes on, so the page always keeps the id of the last answer.
//
// Only a solution that was checked is ever given: what could not be solved, or could not be
// checked, is not shown and not charged. See passed(), below.
//
// Nothing here waits for a model. Each look() asks how the work stands, and does the next
// step if one is due. A finished solution that the numbers confirm is kept, so that the next
// one who asks for the same equation has it at once. And while an equation is being solved,
// everybody else who asks for it waits for the same solution: a class that types the equation
// on the blackboard costs one solution, not thirty.

import { startSolution, readSolution, stopSolution, solverConfigured, tidy, MAX_USD as ASTRA_MAX_USD } from './_solver.js';
import { startClaudeSolution, startClaudeReview, readClaude, stopClaude, claudeConfigured, CLAUDE_MAX_USD } from './_claude.js';
import { checkOnServer, readEquation } from './_check.js';
import { today, readDay, changeDay, whyNot, roomFor } from './_ledger.js';
import { keepSolved, keepRefused, nameOfQuestion } from './_solved.js';

export const ID = /^(?=.)(resp_[A-Za-z0-9_-]{4,160})?(?:~(sesn_[A-Za-z0-9_-]{4,80}))?$/;

const say = (event, facts) => console.log(JSON.stringify({ event, ...facts }));
const complain = (event, error) => console.error(event + ':', error?.status ?? '', error?.code ?? error?.type ?? '', String(error?.message || error).slice(0, 300));

// The ledger must not stand between a student and a solution that is already paid for. When
// it cannot be reached here, the solution is delivered and the fact is written to the log.
async function account(day, edit) {
  try { return await changeDay(day || today(), edit); }
  catch (e) { complain('LEDGER NOT WRITTEN', e); return null; }
}

/* ---------------------------------------------------------------- the beginning */
const starting = new Map();       // the questions that this server instance is starting now
export async function begin(question, mark) {
  const eq = process.env.SOLUTIONS_KEPT === 'off' ? '' : nameOfQuestion(question.equation);
  const other = eq && starting.get(eq);
  if (other) {
    const r = await other;              // its trouble, if any, would be mine as well
    if (!r.refused) return { ...r, joined: true };
  }
  const mine = start(question, mark, eq);
  if (eq) starting.set(eq, mine);
  try { return await mine; }
  finally { if (starting.get(eq) === mine) starting.delete(eq); }
}

async function start({ equation, points }, mark, eq) {
  if (!solverConfigured() && !claudeConfigured()) return { refused: 'closed' };
  const day = today();
  // Without the account nothing new is started: this is the one place where money is at stake.
  const reserve = solverConfigured() ? ASTRA_MAX_USD : CLAUDE_MAX_USD;
  const now = await readDay(day);
  const same = underWay(now, eq);
  if (same) return same;
  if (givenUp(now, eq)) return { refused: 'tried' };
  const no = whyNot(now, mark, reserve);
  if (no) return { refused: no };

  let astra = null, claude = null, unknown = false;
  if (solverConfigured()) {
    try { astra = await startSolution(equation, points, day); }
    catch (e) {
      complain('ASTRA DID NOT START', e);
      if (!claudeConfigured()) throw e;
      unknown = e?.status === undefined;   // no answer at all: it may have started all the same
    }
  }
  if (!astra) {
    claude = await startClaudeSolution(equation, points, day);
    say('claude_takes_over', { id: claude.id, at: 'start' });
  }

  // Written after the start, because the id is needed; so the limits are looked at again
  // here, on the account as it is now. Of many who press at the same moment, those who come
  // too late are stopped within a second or two of having started.
  let late = '', joined = null;
  const key = astra ? astra.id : claude.id;
  await changeDay(day, (data) => {
    joined = underWay(data, eq);
    late = joined ? '' : whyNot(data, mark, astra ? ASTRA_MAX_USD : CLAUDE_MAX_USD);
    if (joined || late) return false;
    data.jobs[key] = { at: new Date().toISOString(), who: mark, ...(eq ? { eq } : {}), ...(astra ? { astra: { usd: ASTRA_MAX_USD, done: 0 } } : { claude: { id: claude.id, usd: CLAUDE_MAX_USD, done: 0, why: 'takes over' } }) };
    if (unknown) data.jobs[key].astra = { usd: ASTRA_MAX_USD, done: 1 };
  }).catch(async (e) => { await stop(astra, claude); throw e; });
  if (joined) { await stop(astra, claude); say('joined', { id: joined.id }); return joined; }
  if (late) { await stop(astra, claude); return { refused: late }; }

  return astra ? { id: astra.id, stage: 'astra' } : { id: '~' + claude.id, stage: 'claude_solves' };
}

// The same question, being solved now or solved today and not a failure: { id, stage, joined }
// or null. joined: it is somebody else's work, and not to be stopped.
function underWay(data, eq) {
  if (!eq) return null;
  const found = Object.entries(data.jobs || {}).find(([, j]) => j.eq === eq && !j.failed && !j.refused);
  if (!found) return null;
  const [key, j] = found, alone = key.startsWith('sesn_');
  return { id: (alone ? '' : key) + (j.claude ? '~' + j.claude.id : ''), stage: j.claude ? (alone || !j.astra ? 'claude_solves' : 'claude_checks') : 'astra', joined: true };
}

// An equation that both models worked on today without a solution that passes the check, or that
// failed twice for another reason, is not tried again today: each time costs a dollar or two.
export function givenUp(data, eq) {
  const jobs = eq ? Object.values(data.jobs || {}).filter((j) => j.eq === eq) : [];
  return jobs.some((j) => j.refused) || jobs.filter((j) => j.failed).length >= 2;
}

async function stop(astra, claude) {
  try { if (astra) await stopSolution(astra.id); if (claude) await stopClaude(claude.id); }
  catch (e) { complain('COULD NOT STOP', e); }
}

// Work that nobody will read.
export async function abandon(id) {
  const m = ID.exec(id);
  if (m) await stop(m[1] ? { id: m[1] } : null, m[2] ? { id: m[2] } : null);
}

/* ---------------------------------------------------------------- how does it stand? */
// mayAsk: false only takes note of what is finished; nobody is waiting, so Claude is not
// started.
export async function look(id, { mayAsk = true } = {}) {
  const m = ID.exec(id);
  if (!m) return { status: 'failed', reason: 'not_found' };
  const [, astraId, claudeId] = m;
  return claudeId ? lookAtClaude(astraId, claudeId, id) : lookAtAstra(astraId, mayAsk);
}

// Why Claude is asked - in words, because Claude reads them. '' means nobody needs to ask.
function doubt(solution, check) {
  const self = solution.self_assessment || {};
  const why = [];
  if (check.status !== 'verified') why.push(check.why || 'The numeric check did not confirm the solution.');
  if (self.confidence && self.confidence !== 'high') why.push('Its author is not certain of it.' + (self.reason ? ' ' + self.reason : ''));
  else if (self.hard && process.env.SECOND_OPINION_WHEN_HARD === 'on') why.push('It is not a routine exercise.' + (self.reason ? ' ' + self.reason : ''));
  return why.join(' ').slice(0, 1500);
}

async function lookAtAstra(astraId, mayAsk) {
  const r = await readSolution(astraId);
  if (r.state === 'working') return { status: 'working', id: astraId, stage: 'astra' };
  if (r.reason === 'not_found') return { status: 'failed', reason: 'not_found' };

  const question = r.question || {};
  const check = r.solution ? checkOnServer(question.equation, r.solution, question.points) : null;
  const why = r.solution ? doubt(r.solution, check) : 'takes over: ' + r.reason;

  // Claude is started at most once for a question, however often the page asks: what is
  // written in the account decides.
  let asked = null, started = null;
  const wanted = why && mayAsk && claudeConfigured() && question.equation;
  await account(r.day, async (data) => {
    const job = data.jobs[astraId] || (data.jobs[astraId] = { at: new Date().toISOString(), who: '', astra: { usd: 0, done: 0 } });
    if (job.claude) { asked = job.claude.id; return false; }
    if (job.astra.done && !wanted) return false;
    job.astra = { usd: r.cost_usd, done: 1 };
    if (wanted && roomFor(data, CLAUDE_MAX_USD)) {
      if (!started) {
        try {
          started = r.solution
            ? await startClaudeReview(question.equation, question.points, r.solution, why, r.day)
            : await startClaudeSolution(question.equation, question.points, r.day);
        } catch (e) { complain('CLAUDE DID NOT START', e); }
      }
      if (started) job.claude = { id: started.id, usd: CLAUDE_MAX_USD, done: 0, why: why.slice(0, 200) };
    }
    asked = job.claude ? job.claude.id : null;
  });
  if (started && asked !== started.id) await stop(null, started);   // somebody else asked first

  if (asked) {
    say(r.solution ? 'claude_is_asked' : 'claude_takes_over', { astra: astraId, claude: asked, why });
    return { status: 'working', id: astraId + '~' + asked, stage: r.solution ? 'claude_checks' : 'claude_solves' };
  }
  if (!r.solution) { await failed(r.day, astraId); return { status: 'failed', reason: r.reason }; }
  say('solution', { id: astraId, by: 'astra', model: r.model, effort: r.effort, usage: r.usage, cost_usd: r.cost_usd, numeric: check.status, why });
  // `why` here means: a second opinion was wanted and could not be had (the day's ceiling, or
  // Claude did not start). The page says so.
  return finished({ status: 'done', id: astraId, solution: withoutSelf(r.solution), by: 'astra', second: why ? { result: 'missing' } : null, model: r.model, effort: r.effort }, question, r.day, astraId, check);
}

async function lookAtClaude(astraId, claudeId, id) {
  const r = await readClaude(claudeId);
  const alone = !astraId;
  if (r.state === 'working') return { status: 'working', id, stage: alone || r.task === 'solve' ? 'claude_solves' : 'claude_checks' };
  if (r.reason === 'not_found') return { status: 'failed', reason: 'not_found' };

  await account(r.day, (data) => {
    const job = data.jobs[astraId || claudeId];
    if (!job || !job.claude || job.claude.done) return false;
    job.claude.usd = r.cost_usd ?? job.claude.usd;
    job.claude.done = 1;
  });

  // Astra's own solution, when there is one: it is still stored where it was made.
  let first = null;
  if (!alone) {
    try { const a = await readSolution(astraId); if (a.solution) first = a; }
    catch (e) { complain('ASTRA CANNOT BE READ BACK', e); }
  }
  const question = (first && first.question) || r.question || {};
  let second = r.solution && r.solution.final_answer ? tidy(r.solution, question.equation) : null;
  const facts = { astra: astraId || null, claude: claudeId, model: r.model, effort: r.effort, usage: r.usage, cost_usd: r.cost_usd };

  if (first && r.approved !== undefined) {
    say('solution', { by: 'astra', second: 'approved', how: r.approved, ...facts });
    return finished({ status: 'done', id, solution: withoutSelf(first.solution), by: 'astra', second: { result: 'approved' }, model: first.model, effort: first.effort, second_model: r.model }, question, r.day, astraId);
  }
  if (second) {
    // Claude's word against Astra's: the numbers decide, where they can.
    if (first) {
      const a = checkOnServer(question.equation, first.solution, question.points).status;
      const c = checkOnServer(question.equation, second, question.points);
      if (a === 'verified' && (c.status === 'mismatch' || c.status === 'partly' || c.order > 1 && c.status !== 'verified')) {
        say('solution', { by: 'astra', second: 'overruled by the numbers', ...facts });
        return finished({ status: 'done', id, solution: withoutSelf(first.solution), by: 'astra', second: { result: 'missing' }, model: first.model, effort: first.effort }, question, r.day, astraId);
      }
    }
    say('solution', { by: 'claude', second: first ? 'corrected' : 'alone', ...facts });
    return finished({ status: 'done', id, solution: withoutSelf(second), by: 'claude', second: first ? { result: 'corrected' } : null, model: r.model, effort: r.effort, first_model: first ? first.model : undefined }, question, r.day, astraId || claudeId);
  }
  // Claude has nothing to show. Astra's solution is still a solution - with its label.
  complain('CLAUDE FAILED', new Error(r.reason || 'approved a solution that is not there'));
  if (first) {
    say('solution', { by: 'astra', second: 'missing', ...facts });
    return finished({ status: 'done', id, solution: withoutSelf(first.solution), by: 'astra', second: { result: 'missing' }, model: first.model, effort: first.effort }, question, r.day, astraId);
  }
  await failed(r.day, astraId || claudeId);
  return { status: 'failed', reason: r.reason || 'unknown' };
}

// Nobody else is sent to wait for work that has come to nothing.
function failed(day, key) {
  return account(day, (data) => { if (!data.jobs[key] || data.jobs[key].failed) return false; data.jobs[key].failed = 1; });
}

// Was it checked?  Yes, when the numbers confirm the formula; and when the numbers have nothing to
// say (no closed form, or a formula they cannot decide) but a second model solved the equation on
// its own and agrees. No, when the numbers contradict it anywhere, whatever the models say, and
// when nobody could check it.
export function passed(payload, check) {
  if (check.order > 1) return check.status === 'verified';
  const agreed = Boolean(payload.second) && payload.second.result !== 'missing';
  return check.status === 'verified' || (check.status === 'unverified' && agreed);
}

// The last step of every way through this file. What passed is kept, so that the next one who
// asks has it at once, and is given. What did not pass is given to nobody.
async function finished(payload, question, day, key, check) {
  let c = check;
  if (!c) {
    try { c = checkOnServer(question.equation, payload.solution, question.points); }
    catch (e) { complain('THE CHECK ITSELF FAILED', e); c = { order: readEquation(question.equation).order, status: 'unverified', why: 'The check could not run.' }; }
  }
  if (passed(payload, c)) {
    try { if (question.equation) await keepSolved(question.equation, payload); }
    catch (e) { complain('NOT KEPT', e); }
    return payload;
  }
  let first = false;
  await account(day, (data) => { const j = data.jobs[key]; first = Boolean(j) && !j.refused; if (!first) return false; j.refused = 1; });
  if (first) {
    say('not_given', { id: payload.id, by: payload.by, second: payload.second, numeric: c.status, why: c.why });
    await keepRefused(question.equation, payload, c);
  }
  return { status: 'failed', reason: 'not_checked' };
}

// What the author thinks of the work is for us, not for the student.
function withoutSelf({ self_assessment, ...solution }) { return solution; }

/* ---------------------------------------------------------------- the account, for the owner */
// A student may close the page before the solution is there; then nobody asks again, and the
// highest possible cost stays in the account. This asks for them.
export async function settle(day) {
  const data = await readDay(day);
  const open = Object.entries(data.jobs).filter(([, j]) => (j.astra && !j.astra.done) || (j.claude && !j.claude.done));
  const old = open.filter(([, j]) => Date.now() - Date.parse(j.at) > 3 * 60 * 1000).slice(0, 10);
  for (const [key, j] of old) {
    try { await look((key.startsWith('resp_') ? key : '') + (j.claude ? '~' + j.claude.id : ''), { mayAsk: false }); }
    catch (e) { complain('COULD NOT SETTLE ' + key, e); }
  }
  return old.length ? readDay(day) : data;
}
