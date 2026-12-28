// node test/make-fixtures.mjs
// Writes hand-written solutions in the exact shape the API returns, for the page test.
// They are FIXTURES written by hand to exercise the page - not output of the model. The
// numbers in them are computed here, so the fixture cannot carry an arithmetic slip.
import { writeFileSync } from 'node:fs';

const f7 = (v) => v.toFixed(7);

// ---- 1. the equation the page opens with: y' + tan(x) y = x sin(2x)
{
  const C = 1, x = 0.7;
  const y = C * Math.cos(x) - 2 * x * Math.cos(x) ** 2 + Math.sin(2 * x);
  const dy = -C * Math.sin(x) - 2 * Math.cos(x) ** 2 + 4 * x * Math.cos(x) * Math.sin(x) + 2 * Math.cos(2 * x);
  const rhs = x * Math.sin(2 * x) - Math.tan(x) * y;
  const solution = {
    equation_latex: "y' + \\tan(x)\\,y = x\\sin(2x)",
    understood: '',
    classification: 'A first-order linear equation \\(y\' + p(x)\\,y = q(x)\\) with \\(p(x)=\\tan x\\) and \\(q(x)=x\\sin 2x\\).',
    method: 'Integrating factor: multiplying by \\(\\mu(x)=e^{\\int p\\,dx}\\) turns the left side into the derivative of \\(\\mu y\\).',
    steps: [
      { text: 'The integrating factor, on an interval where \\(\\cos x>0\\):', math: '\\mu(x)=e^{\\int \\tan x\\,dx}=e^{-\\ln(\\cos x)}=\\frac{1}{\\cos x}' },
      { text: 'Multiply the equation by \\(\\mu\\). The left side becomes an exact derivative, and \\(\\sin 2x = 2\\sin x\\cos x\\) simplifies the right side:', math: '\\left(\\frac{y}{\\cos x}\\right)\' = \\frac{x\\sin 2x}{\\cos x} = 2x\\sin x' },
      { text: 'Integrate by parts with \\(u=2x\\), \\(dv=\\sin x\\,dx\\):', math: '\\int 2x\\sin x\\,dx = -2x\\cos x + \\int 2\\cos x\\,dx = -2x\\cos x + 2\\sin x + C' },
      { text: 'Therefore', math: '\\frac{y}{\\cos x} = -2x\\cos x + 2\\sin x + C' },
      { text: 'Multiply by \\(\\cos x\\) and use \\(2\\sin x\\cos x=\\sin 2x\\):', math: 'y = C\\cos x - 2x\\cos^2 x + \\sin 2x' },
    ],
    has_closed_form: true,
    final_answer: { latex: 'y = C\\cos x - 2x\\cos^{2}x + \\sin 2x', remark: 'The formula is defined for every \\(x\\); it solves the equation wherever \\(\\cos x\\neq 0\\).' },
    general_solution: { C_of_x_and_y: 'y/cos(x) + 2*x*cos(x) - 2*sin(x)', y_of_x_and_C: 'C*cos(x) - 2*x*cos(x)^2 + sin(2*x)' },
    check_substitution: [
      { text: 'Differentiate the solution:', math: "y' = -C\\sin x - 2\\cos^2 x + 4x\\cos x\\sin x + 2\\cos 2x" },
      { text: 'Compute the second term of the left side:', math: '\\tan x\\cdot y = C\\sin x - 2x\\sin x\\cos x + 2\\sin^2 x' },
      { text: 'Add. The terms with \\(C\\) cancel, and \\(-2\\cos^2x+2\\sin^2x=-2\\cos 2x\\) cancels \\(2\\cos 2x\\):', math: "y' + \\tan x\\cdot y = 2x\\sin x\\cos x = x\\sin 2x" },
    ],
    check_numeric: [
      { text: `Take \\(C=${C}\\) and \\(x=${x}\\).`, math: `y = \\cos ${x} - ${2 * x}\\cos^2 ${x} + \\sin ${2 * x} = ${f7(y)}` },
      { text: 'From the solution:', math: `y' = ${f7(dy)}` },
      { text: 'From the equation, \\(y\' = x\\sin 2x - \\tan x\\cdot y\\):', math: `${x}\\cdot\\sin ${2 * x} - \\tan ${x}\\cdot ${f7(y)} = ${f7(rhs)}` },
    ],
    domain: 'The equation is defined where \\(\\tan x\\) is: \\(x\\neq \\tfrac{\\pi}{2}+k\\pi\\). The solution formula is defined for all \\(x\\).',
    irreversible_steps: 'None. The equation was multiplied by \\(1/\\cos x\\), which is defined and non-zero on each interval of the domain; nothing was divided by an expression in \\(y\\).',
    existence_uniqueness: 'With \\(f(x,y)=x\\sin 2x-\\tan x\\cdot y\\), both \\(f\\) and \\(\\partial f/\\partial y=-\\tan x\\) are continuous on every strip \\(-\\tfrac{\\pi}{2}+k\\pi<x<\\tfrac{\\pi}{2}+k\\pi\\), so exactly one solution passes through each point of a strip. On the lines \\(x=\\tfrac{\\pi}{2}+k\\pi\\) the hypotheses fail: every curve of the family meets them at \\(y=0\\).',
    singular_solutions: [],
    notes: 'All solution curves pass through the points \\(\\left(\\tfrac{\\pi}{2}+k\\pi,\\,0\\right)\\), which is why the curves on the page pinch together there.',
  };
  writeFileSync(new URL('./fixture_linear_tan.json', import.meta.url), JSON.stringify({ status: 'done', solution, usage: { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 }, model: 'TEST FIXTURE (written by hand)', effort: 'none' }, null, 1));
}

// ---- 2. an equation with a singular solution: y' = y^2
{
  const C = 2, x = 0.5;
  const y = 1 / (C - x), dy = 1 / (C - x) ** 2;
  const solution = {
    equation_latex: "y' = y^{2}",
    understood: 'Only a right-hand side was given, so the equation is read as \\(y\' = y^2\\).',
    classification: 'A first-order separable equation; it is also autonomous.',
    method: 'Separation of variables: the right side depends on \\(y\\) only.',
    steps: [
      { text: 'For \\(y\\neq 0\\) divide by \\(y^2\\):', math: '\\frac{dy}{y^{2}} = dx' },
      { text: 'Integrate both sides:', math: '-\\frac{1}{y} = x - C' },
      { text: 'Solve for \\(y\\):', math: 'y = \\frac{1}{C - x}' },
    ],
    has_closed_form: true,
    final_answer: { latex: 'y = \\frac{1}{C - x}', remark: 'Each curve lives on \\(x<C\\) or on \\(x>C\\) and blows up at \\(x=C\\).' },
    general_solution: { C_of_x_and_y: 'x + 1/y', y_of_x_and_C: '1/(C - x)' },
    check_substitution: [
      { text: 'Differentiate:', math: "y' = \\frac{1}{(C-x)^{2}}" },
      { text: 'The right side of the equation:', math: 'y^{2} = \\frac{1}{(C-x)^{2}}' },
    ],
    check_numeric: [
      { text: `Take \\(C=${C}\\) and \\(x=${x}\\).`, math: `y = \\frac{1}{${C}-${x}} = ${f7(y)}` },
      { text: 'From the solution and from the equation:', math: `y' = \\frac{1}{(${C}-${x})^{2}} = ${f7(dy)}, \\qquad y^{2} = ${f7(y * y)}` },
    ],
    domain: 'The equation is defined in the whole plane. The solution \\(y=1/(C-x)\\) is defined for \\(x\\neq C\\).',
    irreversible_steps: 'One division, by \\(y^{2}\\). It vanishes on \\(y=0\\), and \\(y\\equiv 0\\) is itself a solution - it was set aside by the division.',
    existence_uniqueness: '\\(f(x,y)=y^{2}\\) and \\(\\partial f/\\partial y=2y\\) are continuous everywhere, so exactly one solution passes through every point - locally. The solutions with \\(y\\neq 0\\) do not exist for all \\(x\\): they blow up at \\(x=C\\).',
    singular_solutions: [
      { latex: 'y \\equiv 0', y_of_x: '0', explanation: 'It satisfies \\(y\'=0=y^{2}\\), and no value of \\(C\\) gives it: \\(1/(C-x)\\) is never zero. It was lost when dividing by \\(y^{2}\\).' },
    ],
    notes: '',
  };
  writeFileSync(new URL('./fixture_singular_y2.json', import.meta.url), JSON.stringify({ status: 'done', solution, usage: { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 }, model: 'TEST FIXTURE (written by hand)', effort: 'none' }, null, 1));
}

// ---- 3. a wrong formula, to see that the page says so: y' = y + x with a sign error
{
  const solution = {
    equation_latex: "y' = y + x",
    understood: '',
    classification: 'A first-order linear equation.',
    method: 'Integrating factor.',
    steps: [{ text: 'THIS FIXTURE IS WRONG ON PURPOSE: the constant term has the wrong sign.', math: 'y = Ce^{x} - x + 1' }],
    has_closed_form: true,
    final_answer: { latex: 'y = Ce^{x} - x + 1', remark: '' },
    general_solution: { C_of_x_and_y: '(y + x - 1)*exp(-x)', y_of_x_and_C: 'C*exp(x) - x + 1' },
    check_substitution: [],
    check_numeric: [],
    domain: 'The whole plane.',
    irreversible_steps: 'None.',
    existence_uniqueness: 'Everywhere.',
    singular_solutions: [],
    notes: '',
  };
  writeFileSync(new URL('./fixture_wrong_formula.json', import.meta.url), JSON.stringify({ status: 'done', solution, usage: { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 }, model: 'TEST FIXTURE (written by hand)', effort: 'none' }, null, 1));
}

// ---- 4. no closed form, to see what the page shows when there is no formula to check: y' = x^2 + y^2
{
  const solution = {
    equation_latex: "y' = x^{2} + y^{2}",
    understood: 'Only a right-hand side was given, so the equation is read as \\(y\' = x^{2}+y^{2}\\).',
    classification: 'A first-order Riccati equation.',
    method: 'The substitution \\(y=-u\'/u\\) turns it into a linear equation of second order.',
    steps: [
      { text: 'Substitute \\(y=-u\'/u\\) and cancel the squared terms:', math: "-\\frac{u''}{u}+\\left(\\frac{u'}{u}\\right)^{2}=x^{2}+\\left(\\frac{u'}{u}\\right)^{2}\\quad\\Longrightarrow\\quad u''+x^{2}u=0" },
      { text: 'The solutions of this linear equation are Bessel functions of order \\(1/4\\). They are not elementary functions.', math: '' },
    ],
    has_closed_form: false,
    final_answer: { latex: "y=-\\frac{u'}{u},\\qquad u''+x^{2}u=0", remark: 'There is no solution in elementary functions.' },
    general_solution: { C_of_x_and_y: null, y_of_x_and_C: null },
    check_substitution: [{ text: 'With \\(u\'\'=-x^{2}u\\):', math: "y'=-\\frac{u''}{u}+\\left(\\frac{u'}{u}\\right)^{2}=x^{2}+y^{2}" }],
    check_numeric: [],
    domain: 'The equation is defined in the whole plane. Every solution blows up at a finite \\(x\\).',
    irreversible_steps: 'Division by \\(u\\); a zero of \\(u\\) is a pole of \\(y\\).',
    existence_uniqueness: 'Everywhere: \\(f\\) and \\(\\partial f/\\partial y=2y\\) are continuous.',
    singular_solutions: [],
    notes: '',
  };
  writeFileSync(new URL('./fixture_no_closed_form.json', import.meta.url), JSON.stringify({ status: 'done', solution, usage: { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 }, model: 'TEST FIXTURE (written by hand)', effort: 'none' }, null, 1));
}
console.log('fixtures written');
