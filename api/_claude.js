// Claude: the second opinion, and the stand-in when Astra cannot work.
//
// Astra solves. Claude is asked when the exercise is hard, when Astra is not confident, or when
// there is any other reason for a check; and it takes over the moment Astra cannot work.
// The model: Opus 5.5 at effort max.
//
//   CLAUDE_MODEL        default claude-opus-5-5   (claude-opus-5-6 is newer and costs the same)
//   CLAUDE_EFFORT       default max
//   CLAUDE_MAX_USD      default 3 - the budget of one session; Claude stops when it is reached
//                       (real runs of 2026-12-28: a second opinion $0.46, a whole solution $1.28)
//   ANTHROPIC_API_KEY   the key. It lives in Vercel only.
//
// Written from the Anthropic documentation as read on 2026-12-28 (platform.claude.com/docs):
// Claude Managed Agents - agents, environments, sessions, custom tools, session budgets.
//
// Why a session and not one call to the Messages API. At effort max an answer takes minutes,
// longer than one serverless call may run on this Vercel plan (300 s), and the Messages API
// has no "start now, read later". A session has: it works on Anthropic's side, and this
// endpoint only asks how it stands - the same way it does with Astra.
//
// How the solution comes back. The agent has two tools of its own and nothing else - no
// files, no web, no shell. It hands its work in by calling one of them, so what arrives is
// data and not text to be cut out of an answer. Nothing answers the call: the session stays
// idle afterwards, and an idle session costs nothing.

import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { solutionSpec, REVIEW_INSTRUCTIONS } from './_instructions.js';
import { questionFor } from './_question.js';

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
export const CLAUDE_EFFORT = process.env.CLAUDE_EFFORT || 'max';
export const CLAUDE_MAX_USD = Number(process.env.CLAUDE_MAX_USD) || 3;
const APP = 'direction_field';

export function claudeConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

// No call here waits on the model, so a call that hangs is given up early.
function anthropic() {
  return new Anthropic({ timeout: 20000, maxRetries: 1 });
}

function agentFor(order) {
  const { instructions, schema } = solutionSpec(order);
  return {
    model: { id: CLAUDE_MODEL, effort: CLAUDE_EFFORT },
    system: instructions + '\n\n' + REVIEW_INSTRUCTIONS,
    tools: [
      {
        type: 'custom',
        name: 'submit_solution',
        description: 'Hands in a complete worked solution. The input is the JSON object described under "The fields", with every field present. Call it once, when the solution is finished and checked.',
        input_schema: schema,
      },
      {
        type: 'custom',
        name: 'approve_solution',
        description: 'Only when the input holds "other_solution": hands in that the other solution is right and complete as it stands. Call it instead of submit_solution, once, after you have solved the equation yourself and compared.',
        input_schema: {
          type: 'object',
          additionalProperties: false,
          required: ['how_checked'],
          properties: { how_checked: { type: 'string', description: 'One or two sentences: what you really did to confirm the solution, and nothing you did not do.' } },
        },
      },
    ],
  };
}
// The name carries a fingerprint of everything above. A change of model, effort, wording or
// schema makes a new agent by itself; nobody has to remember to update one.
const ENVIRONMENT_NAME = 'direction-field';

// Looked up once for as long as this server instance lives, created when missing. Two
// instances that start at the same moment may both create one: harmless, they are alike.
const places = new Map();
async function findOrCreate(client, spec, name) {
  let environment = null, agent = null;
  for await (const e of client.beta.environments.list()) if (e.name === ENVIRONMENT_NAME && !e.archived_at) { environment = e.id; break; }
  for await (const a of client.beta.agents.list()) if (a.name === name && !a.archived_at) { agent = a.id; break; }
  if (!environment) {
    environment = (await client.beta.environments.create({
      name: ENVIRONMENT_NAME,
      description: 'The full solutions of the ODE Direction Field app. The agent has no tools that run here.',
      config: { type: 'cloud', networking: { type: 'limited' } },
    })).id;
  }
  if (!agent) agent = (await client.beta.agents.create({ name, ...spec })).id;
  return { environment, agent };
}
function whereToWork(client, order) {
  const spec = agentFor(order);
  const fingerprint = createHash('sha256').update(JSON.stringify(spec)).digest('hex').slice(0, 12);
  const name = 'Direction Field solver ' + fingerprint;
  if (!places.has(name)) places.set(name, findOrCreate(client, spec, name).catch(e => { places.delete(name); throw e; }));
  return places.get(name);
}

async function start(input, task, day) {
  const client = anthropic();
  const at = await whereToWork(client, input.order);
  const session = await client.beta.sessions.create({
    agent: at.agent,
    environment_id: at.environment,
    title: task === 'review' ? 'second opinion' : 'full solution',
    // The question again, beside the message itself: without it no solution can be checked.
    metadata: { app: APP, task, day: day || '', equation: input.equation, points: JSON.stringify(input.points || []) },
    budget: { type: 'limit', max_list_cost: { amount: String(Math.round(CLAUDE_MAX_USD * 100)), currency: 'USD' } },
    initial_events: [{ type: 'user.message', content: [{ type: 'text', text: JSON.stringify(input) }] }],
  });
  return { id: session.id };
}

// Claude solves the equation from the beginning (Astra cannot work).
export function startClaudeSolution(equation, points, day) {
  return start(questionFor(equation, points), 'solve', day);
}

// Claude is asked about Astra's solution: approve it, or hand in a corrected one.
// `why` is what made us ask, in plain words - the numeric check, or Astra's own doubt.
export function startClaudeReview(equation, points, solution, why, day) {
  return start({ ...questionFor(equation, points), other_solution: solution, why_you_are_asked: why }, 'review', day);
}

function costOf(session) {
  const cents = Number(session.usage?.list_cost?.amount);
  return Number.isFinite(cents) ? cents / 100 : null;
}

// How does the work stand?
//   { state: 'working' }
//   { state: 'done', solution, question, ... }  a complete solution
//   { state: 'done', approved: 'how', ... }     the other solution is right
//   { state: 'failed', reason, cost_usd }
export async function readClaude(id) {
  const client = anthropic();
  const session = await client.beta.sessions.retrieve(id);
  if (session.metadata?.app !== APP) return { state: 'failed', reason: 'not_found', cost_usd: 0 };
  const cost_usd = costOf(session), task = session.metadata.task || 'solve', day = session.metadata.day || '';
  if (session.status === 'running' || session.status === 'rescheduling') return { state: 'working', task, day, cost_usd };

  const facts = { cost_usd, task, day, model: session.agent?.model?.id || CLAUDE_MODEL, effort: CLAUDE_EFFORT,
    usage: { input_tokens: session.usage?.input_tokens ?? null, output_tokens: session.usage?.output_tokens ?? null, seconds: session.usage?.active_seconds ?? null } };
  let last = null, stop = null, seen = false, question = null;
  try { if (session.metadata.equation) question = { equation: session.metadata.equation, points: JSON.parse(session.metadata.points || '[]') }; } catch { /* the message has it too */ }
  for await (const e of client.beta.sessions.events.list(id, { types: ['user.message', 'agent.custom_tool_use', 'session.status_idle'] })) {
    if (e.type === 'user.message') {
      seen = true;
      try { const asked = JSON.parse(e.content[0].text); question ??= { equation: asked.equation, points: asked.points || [] }; } catch { /* not ours */ }
    } else if (e.type === 'agent.custom_tool_use') last = e;
    else stop = e.stop_reason?.type || null;
  }
  if (last?.name === 'approve_solution') return { state: 'done', approved: String(last.input?.how_checked || ''), question, ...facts };
  if (last?.name === 'submit_solution') return { state: 'done', solution: last.input, question, ...facts };
  // Idle, but it has not begun yet: a session is idle for a moment between its creation and
  // its first turn.
  if (session.status === 'idle' && !stop) return { state: 'working', task, day, cost_usd };
  return { state: 'failed', reason: session.status === 'terminated' ? 'terminated' : (stop || (seen ? 'no_answer' : 'not_started')), ...facts };
}

// For work that must not go on (the day's limit was reached while it started).
export async function stopClaude(id) {
  await anthropic().beta.sessions.events.send(id, { events: [{ type: 'user.interrupt' }] });
}

// The transcripts stay at Anthropic until they are deleted. An equation and its solution are
// not personal, but there is no reason to keep them: api/spending.js calls this now and then.
export async function deleteOldSessions(olderThanHours) {
  const client = anthropic();
  const before = new Date(Date.now() - olderThanHours * 3600 * 1000).toISOString();
  let n = 0;
  for await (const s of client.beta.sessions.list({ 'created_at[lte]': before, limit: 20 })) {
    if (s.metadata?.app !== APP || s.status === 'running') continue;
    await client.beta.sessions.delete(s.id);
    if (++n >= 20) break;
  }
  return n;
}
