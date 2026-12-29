// The call to the model. One place, so the endpoint stays about access and limits.
//
// Model: OpenAI gpt-6.2-astra at reasoning effort "max". Both are environment settings, so
// changing them is a change in Vercel and a redeploy, not a change of code:
//   SOLUTION_MODEL               default gpt-6.2-astra
//   SOLUTION_EFFORT              default max; in Vercel: medium, since 2026-12-29
//   SOLUTION_MAX_OUTPUT_TOKENS   default 40000 - the ceiling on what one solution may cost
//   OPENAI_API_KEY               the key. It lives in Vercel only and never ships in the page
//                                or in the phone app.
// Until 2026-12-28 this was Claude (claude-opus-5) returning plain text:
//   https://github.com/shir-openu/direction_field/blob/89d64475acd18cb070bd83da961d9a7255c895bf/api/full-solution.js
//
// Written from the OpenAI documentation as read on 2026-12-28 (developers.openai.com):
// Responses API, reasoning: { effort }, text.format json_schema, background mode.
//
// Why background mode. At the highest effort a solution can take minutes, longer than one
// serverless call may run. So the work is started and its id returned at once; the page
// then asks for it by id every few seconds. No call here ever waits on the model.

import OpenAI from 'openai';
import { solutionSpec } from './_instructions.js';
import { questionFor, lettersOf, orderOf } from './_question.js';
import { formulaLimit } from './_check.js';

export const MODEL = process.env.SOLUTION_MODEL || 'gpt-6.2-astra';
export const EFFORT = process.env.SOLUTION_EFFORT || 'max';
// Reasoning tokens count toward this and are billed as output ($40 per 1M on the standard
// tier, read 2026-12-28): 40,000 tokens is at most $1.60 for one solution.
const MAX_OUTPUT_TOKENS = Number(process.env.SOLUTION_MAX_OUTPUT_TOKENS) || 40000;
// Standard tier, prompts up to 272,000 tokens, USD per 1M tokens - for the day's account.
const PRICE = { input: 8, cached: 0.4, output: 40 };
// The most one solution can cost: every output token allowed, and a prompt of 5,000 tokens.
export const MAX_USD = Math.round((MAX_OUTPUT_TOKENS * PRICE.output + 5000 * PRICE.input) / 1e4) / 100;
const APP = 'direction_field';

export function solverConfigured() {
  return Boolean(process.env.OPENAI_API_KEY);
}

// OPENAI_API_KEY from the environment. Neither call here waits on the model, so a call that
// hangs is given up well inside the time one serverless call may run (vercel.json: 60 s).
function openai() {
  return new OpenAI({ timeout: 20000, maxRetries: 1 });
}

function request(effort, equation, points, day) {
  const question = questionFor(equation, points);
  const { instructions, schema } = solutionSpec(question.order);
  return {
    model: MODEL,
    reasoning: { effort },
    max_output_tokens: MAX_OUTPUT_TOKENS,
    background: true,
    // Kept on OpenAI's side so the page can still fetch a solution that took long. What is
    // stored is an equation and its solution - nothing about the person who asked.
    store: true,
    // The instructions go first as a developer message, not in `instructions`: on GPT-6.2
    // models top-level instructions are billed at the uncached rate even on a cache hit.
    input: [
      { role: 'developer', content: instructions },
      { role: 'user', content: JSON.stringify(question) },
    ],
    text: { format: { type: 'json_schema', name: 'ode_solution', schema, strict: true } },
    // Read back in readSolution(): which effort really ran, and that the response is ours.
    // The question is kept with it, so that a second opinion can be asked for later. One
    // value may hold 512 characters: an equation has at most 300.
    metadata: { app: APP, effort, day, equation, points: JSON.stringify(question.points || []) },
  };
}

// Starts the work and returns at once: { id, effort }.
export async function startSolution(equation, points, day = '') {
  const client = openai();
  try {
    const r = await client.responses.create(request(EFFORT, equation, points, day));
    return { id: r.id, effort: EFFORT };
  } catch (e) {
    // gpt-6.2-astra accepts "max" (tried with the real API on 2026-12-28; the documentation
    // does not say so). Should a model refuse it, use the next level down - and report which effort
    // really ran, so that nobody believes it was max when it was not.
    // The wording of that refusal is not known until the first real call; the test for it
    // here is the parameter name, which an error about it has to carry somewhere.
    if (EFFORT === 'max' && e?.status === 400 && /effort/i.test(String(e?.param) + ' ' + String(e?.message))) {
      console.error('effort "max" was refused for ' + MODEL + ', falling back to "xhigh":', e.message);
      const r = await client.responses.create(request('xhigh', equation, points, day));
      return { id: r.id, effort: 'xhigh' };
    }
    throw e;
  }
}

// For a solution that must not go on (the day's limit was reached while it started).
export async function stopSolution(id) { await openai().responses.cancel(id); }

// A formula for the checking program may hold arithmetic and nothing else. The page parses
// these itself and never evaluates them as code; this is the same rule one step earlier.
const FORMULA_NAMES = new Set(['x', 'y', 'C', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth', 'asinh', 'acosh', 'atanh', 'sec', 'csc', 'cot', 'exp', 'ln', 'log', 'log10', 'sqrt', 'cbrt', 'abs', 'pi', 'e']);
function formulaOrNull(s, letters, limit = 600) {
  if (typeof s !== 'string' || !s.trim() || s.length > limit) return null;
  if (!/^[0-9A-Za-z_+\-*/^().\s]+$/.test(s)) return null;
  for (const name of s.match(/[A-Za-z_][A-Za-z_0-9]*/g) || []) {
    if (!FORMULA_NAMES.has(name) && !letters.includes(name) && !/^[eE]\d*$/.test(name)) return null;
  }
  return s.trim();
}

export function tidy(solution, equation) {
  const gs = solution.general_solution || {};
  solution.equation_as_program = typeof solution.equation_as_program === 'string' ? solution.equation_as_program.trim().slice(0, 400) : '';
  const letters = lettersOf(equation, solution);
  const order = orderOf(equation || solution.equation_as_program);
  let forCase = (f) => formulaOrNull(f, letters);
  if (order > 1) {
    letters.push('sech', 'csch');
    const names = Array.from({ length: order }, (_, i) => 'C' + (i + 1));
    const variables = letters.concat(names);
    const limit = formulaLimit(gs.series);
    forCase = (f) => formulaOrNull(f, variables, limit);      // a case of a nonlinear family has constants of its own
    solution.general_solution = { y_of_x_and_C: formulaOrNull(gs.y_of_x_and_C, variables, limit), series: gs.series == null ? null :
      {about:gs.series.about, through_power:gs.series.through_power} };
    const p = solution.particular_solution;
    solution.particular_solution = p ? { latex: String(p.latex || ''),
      y_of_x: p.how_many === 'none' && p.y_of_x !== null ? '' : formulaOrNull(p.y_of_x, variables, limit),
      ...(p.how_many !== undefined && { how_many:p.how_many }) } : null;
  } else solution.general_solution = {
    C_of_x_and_y: formulaOrNull(gs.C_of_x_and_y, letters),
    y_of_x_and_C: formulaOrNull(gs.y_of_x_and_C, letters),
  };
  solution.singular_solutions = (Array.isArray(solution.singular_solutions) ? solution.singular_solutions : [])
    .map((s) => ({ latex: String(s.latex || ''), y_of_x: forCase(s.y_of_x), explanation: String(s.explanation || '') }));
  return solution;
}

function costOf(usage) {
  const u = usage || {};
  const numbers = {
    input_tokens: u.input_tokens ?? null,
    cached_tokens: u.input_tokens_details?.cached_tokens ?? null,
    output_tokens: u.output_tokens ?? null,
    reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? null,
  };
  const fresh = (numbers.input_tokens || 0) - (numbers.cached_tokens || 0);
  const cost_usd = Math.round((fresh * PRICE.input + (numbers.cached_tokens || 0) * PRICE.cached + (numbers.output_tokens || 0) * PRICE.output) / 1e4) / 100;
  return { usage: numbers, cost_usd };
}

// Asks how the work stands:
//   { state: 'working' } | { state: 'done', solution, ... } | { state: 'failed', reason, ... }
// A finished answer, good or bad, also says what it cost, on which day it was started and
// which question it belongs to.
export async function readSolution(id) {
  const r = await openai().responses.retrieve(id);

  // The id comes from the public page. Only a response this endpoint started is ever read
  // out - nothing else that may one day be stored under the same key.
  if (r.metadata?.app !== APP) return { state: 'failed', reason: 'not_found', cost_usd: 0 };
  if (r.status === 'queued' || r.status === 'in_progress') return { state: 'working' };
  let question = null;
  try { question = { equation: r.metadata.equation || '', points: JSON.parse(r.metadata.points || '[]') }; } catch { /* no question kept */ }
  const facts = { ...costOf(r.usage), model: r.model || MODEL, effort: r.metadata?.effort || EFFORT, day: r.metadata?.day || '', question };
  const failed = (reason) => ({ state: 'failed', reason, ...facts });
  if (r.status === 'incomplete') return failed(r.incomplete_details?.reason || 'incomplete');
  if (r.status !== 'completed') return failed(r.error?.code || r.status || 'unknown');

  // The text is read from the documented output items rather than from a convenience
  // property: message -> content[] -> output_text. A refusal arrives as its own content part.
  const parts = (r.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []);
  if (parts.some((c) => c.type === 'refusal')) return failed('refused');
  const text = parts.filter((c) => c.type === 'output_text').map((c) => c.text).join('');

  let solution;
  try { solution = JSON.parse(text); } catch { return failed('unreadable'); }
  if (!solution || typeof solution !== 'object' || !solution.final_answer) return failed('unreadable');
  return { state: 'done', solution: tidy(solution, question && question.equation), ...facts };
}
