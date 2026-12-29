// The question as the models get it, and the letters that may appear in a formula.
//
// The page, the API and the models must all mean the same equation. So the equation goes to
// the model twice: as the student typed it, and as equation-reader.js read it - with every
// product written out, in x, y and y', the constants and the conditions kept apart.

import { readEquation } from './_check.js';

export function questionFor(equation, points) {
  const question = { equation };
  const r = readEquation(equation);
  if (!r.ok && r.order > 1) return { equation, order: r.order };
  if (r.ok) {
    question.read_as = r.plain;
    if (Object.keys(r.renamed).length) question.letters = r.renamed;
    if (r.order > 1) {
      question.order = r.order;
      if (Object.keys(r.givenConstants).length) question.constants = r.givenConstants;
      if (Object.keys(r.testValues).length) question.test_values = r.testValues;
      if (r.conditions.length) question.conditions = r.conditions;
      return question;
    }
    if (Object.keys(r.constants).length) question.constants = r.constants;
    if (r.initial.length) question.initial_conditions = r.initial;
  }
  if (points && points.length) question.points = points;
  return question;
}

// The constants of the equation: k, K, T_0. A formula for the checking program may use them.
export function lettersOf(equation, solution) {
  let r = readEquation(equation);
  if (!r.ok) r = readEquation(solution && solution.equation_as_program);
  return r.ok ? Object.keys(r.constants) : [];
}

export function orderOf(equation) {
  return readEquation(equation).order || 1;
}
