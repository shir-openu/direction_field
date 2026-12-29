// The numeric check, on the server.
//
// solution-check.js runs on the student's device and shows the student that the solution is
// right. The same program runs here first, for another reason: its verdict is one of the
// things that make Astra ask Claude (api/_flow.js). It costs nothing and does not depend on
// any model.
//
// The equation is read by equation-reader.js, the same file the page reads it with. It makes a
// tree of the text and computes the tree: nothing that the public typed is ever run.

import '../equation-reader.js';  // sets globalThis.DFRead
import '../solution-check.js';   // sets globalThis.DFCheck

const { read } = globalThis.DFRead;
const { verify, MORE_POINTS, OTHER_POINTS } = globalThis.DFCheck;

export const readEquation = read;
export const { formulaLimit } = globalThis.DFCheck;

// y' = f(x,y) as { slope(x,y), residual(x,y,m), constants }, or null when it cannot be read.
export function readOde(equation) {
  const r = read(equation);
  return r.ok ? r : null;
}

// Points of our own beside the student's, so that a solution is also tested where nobody
// clicked - and tested at all when no point was sent.

// Did the author solve the equation that was asked? What they say they read is read here too,
// and the two are compared as equations, not as texts.
function anotherEquation(ode, solution) {
  const said = solution.equation_as_program;
  if (typeof said !== 'string' || !said.trim()) return '';
  const theirs = read(said);
  if (!theirs.ok) return '';                                   // said in a way this program cannot read: no evidence
  const a = ode.key(), b = theirs.key();
  if (ode.order > 1 || theirs.order > 1) {
    const typed = ode.givenConstants || {};
    if (Object.entries(theirs.givenConstants || {}).some(([k,v]) => typed[k] !== v))
      return 'The program equation introduces a parameter assignment the student did not supply.';
    if (a === b) return '';
    // A model may multiply out a typed a=2. Never use private probes to make
    // two different symbolic equations appear equivalent.
    if (ode.order === theirs.order && Object.keys(typed).length && ode.key(typed) === theirs.key(typed)) return '';
    return 'The solution is for a different equation: ' + theirs.plain + '.';
  }
  if (!a || !b || a === b || a[0] !== b[0]) return '';
  // Different keys: look at the numbers, so that a rounding in the last digit is not a reason.
  let differ = 0, same = 0;
  for (const [x, y] of [...MORE_POINTS, ...OTHER_POINTS]) {
    const u = ode.slope(x, y), v = theirs.slope(x, y);
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    if (Math.abs(u - v) > 1e-6 * (1 + Math.abs(u))) differ++; else same++;
  }
  return differ && Object.keys(ode.constants).join() === Object.keys(theirs.constants).join() ? 'The solution is for another equation: ' + theirs.plain + ' instead of ' + ode.plain + '.' : '';
}

// { status: 'verified' | 'partly' | 'mismatch' | 'unverified', why } - why is in plain words,
// for the one who is asked for a second opinion.
export function checkOnServer(equation, solution, points) {
  const typed = read(equation);
  if (!typed.ok && typed.order > 1) {
    return { order: typed.order, status: 'unverified', why: 'The checker could not independently read the typed higher-order equation.', right: 0, wrong: 0 };
  }
  let ode = typed.ok ? typed : null;
  let note = '';
  if (!ode && solution && solution.equation_as_program) {
    ode = readOde(solution.equation_as_program);
    if (ode) note = 'The checking program could not read the equation as it was typed and used the author\'s own reading of it. ';
  }
  if (!ode) return { status: 'unverified', why: 'The checking program could not read the equation.' };
  if (!note) {
    const other = anotherEquation(ode, solution);
    if (other) return { status: 'mismatch', why: other, right: 0, wrong: 1, order: ode.order };
  }
  let v;
  const view = { xmin: -5, xmax: 5 };
  if (ode.order > 1) {
    v = verify(ode, solution, [], view);
    return { order: ode.order, status: v.status, why: note + v.why, right: v.samples, wrong: v.status === 'mismatch' ? 1 : 0,
      choices: v.choices, wronskianAt: v.wronskianAt, conditionsChecked: v.conditionsChecked,
      ...(v.conditionCase !== undefined && { conditionCase:v.conditionCase }),
      ...(v.generalUnchecked && {generalUnchecked:v.generalUnchecked}),
      ...(v.particularSamples && {particularSamples:v.particularSamples}),
      ...(v.howMany && {howMany:v.howMany, conditionRank:v.conditionRank, augmentedRank:v.augmentedRank}),
      ...(v.series && {series:v.series}),
      ...(v.x !== undefined && { x: v.x }) };
  }
  try {
    v = verify(ode, solution, [...(points || []), ...MORE_POINTS], view);
    if (v.status === 'unverified') v = verify(ode, solution, [...(points || []), ...MORE_POINTS, ...OTHER_POINTS], view);
  } catch (e) { return { status: 'unverified', why: note + 'The checking program stopped: ' + e.message }; }
  const at = (p) => '(' + p.x0 + ', ' + p.y0 + ')';
  const wrong = v.points.filter((p) => p.verdict === 'bad').map((p) => 'at ' + at(p) + ': ' + (p.why || 'it leaves the numeric solution curve'));
  const wrongSingular = v.singular.filter((s) => s.verdict === 'bad').map((s) => 'singular solution number ' + (s.index + 1) + ' does not satisfy the equation');
  const right = v.points.filter((p) => p.verdict === 'ok').length;
  let why = '';
  if (wrong.length || wrongSingular.length) {
    why = 'The program formulas were compared with a Runge-Kutta solution of the equation and do not agree ' + [...wrong.slice(0, 3), ...wrongSingular].join('; ') + '.' + (right ? ' They do agree at ' + right + ' other points.' : '');
  } else if (v.status === 'unverified') {
    why = v.formulas.C || v.formulas.y
      ? 'The numeric comparison could not decide at any point: ' + [...new Set(v.points.map((p) => p.why).filter(Boolean))].slice(0, 3).join('; ') + '.'
      : 'There is no program formula to compare with a numeric solution.' + (v.problems.length ? ' ' + v.problems.join(' ') : '');
  }
  return { status: v.status, why: note + why, right, wrong: wrong.length + wrongSingular.length };
}

/* ---- names ---- */
// The key of the equation, and of the condition when one was typed: a solution that was
// written for y(0) = 1 speaks about it.
export function nameOf(r) {
  const key = r.key();
  if (!key) return null;
  if (r.order > 1) {
    // A boundary-value answer is reusable only with the same parameter values
    // and the same derivative data. Never fall back to an unconstrained family.
    const params = Object.entries(r.givenConstants).sort(([a], [b]) => a.localeCompare(b));
    const data = r.conditions.map(c => [c.d, c.x, c.value]).sort((a,b) => a[0]-b[0] || a[1]-b[1] || a[2]-b[2]);
    // Old symbolic, boundary and variable-coefficient answers predate the new
    // checks and series instructions. Keep ordinary constant-coefficient hits.
    const variableCoefficients = !r.linearCoefficients || r.linearCoefficients.slice(1).some(s => /\bx\b/.test(s));
    const version = Object.keys(r.constants).length || data.length || variableCoefficients ? '~v2' : '';
    const exact = key + version + '~' + (params.map(pair => pair.join('_')).join('__') + '~' + data.map(row => row.join('_')).join('__')).replace(/[^0-9a-z_.~\-]/gi, '');
    return { general: exact, exact };
  }
  const at = r.initial.map((p) => p.map((v) => Number(v.toPrecision(9))).join('_')).join('__');
  return { general: key, exact: at ? key + '~' + at.replace(/[^0-9a-z_.\-]/gi, '') : key };
}

// One short name for a question, or '' when its equation cannot be read: api/_flow.js uses it to
// see that somebody is asking for the same thing at this very moment.
export function nameOfQuestion(equation) {
  const r = readEquation(equation), name = r.ok ? nameOf(r) : null;
  return name ? name.exact : '';
}
