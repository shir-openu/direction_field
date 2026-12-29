// node test/equation-reader.test.mjs
// The reader of equations: what people type, and what it must be read as.
import '../equation-reader.js';
import { cases } from './higher-cases.mjs';
const { read } = globalThis.DFRead;
let failed = 0, passed = 0;
const show = (r) => r.ok ? r.plain : 'NOT READ: ' + r.error;
function check(name, ok, got) { if (ok) passed++; else { failed++; console.log('FAIL ' + name + '   got ' + got); } }

// The slope of the page's reading against a formula written here by hand, at places where nothing is special.
const PLACES = [[0.7, 1.3], [1.6, 0.45], [2.2, 1.9], [0.35, 0.8], [1.1, 2.4]];
function slope(text, f, more = {}) {
  const r = read(text);
  if (!r.ok) return check(text, false, show(r));
  const bad = PLACES.find(([x, y]) => { const a = r.slope(x, y), b = f(x, y); return !(Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b))); });
  check(text, !bad, bad && show(r) + ' slope ' + r.slope(...bad) + ' instead of ' + f(...bad) + ' at ' + bad);
  for (const k in more) check(text + '  ' + k, JSON.stringify(r[k]) === JSON.stringify(more[k]), JSON.stringify(r[k]));
}
const { sin, cos, tan, exp, log, sqrt, abs, sinh, cbrt, atan, PI, E } = Math;
for(const [eq,x,y,want] of [
  ["y=x*y'+(y')^2+2",0,3,[-1,1]],["y=x*y'+(y')^2+2",2,1,[-1]],["y=x*y'+(y')^2+2",0,1,[]],
  ["y=x*y'+(y')^3+1",-3,1,[-sqrt(3),0,sqrt(3)]],["y=x*y'+(y')^3+1",-3,-1,[-2,1]],
  ["y=x*y'+(y')^3+1",1,3,[1]],["y=(y'+2)^3",0,0,[-2]],["x*(y')^2+y'=1",0,0,[1]]]) {
  const got=read(eq).fieldSlopes(x,y).sort((a,b)=>a-b);
  check('all real field directions '+eq+' at '+[x,y],got.length===want.length && got.every((m,i)=>abs(m-want[i])<1e-8),got);
}
for (const [eq,x,y,vertical] of [
  ['y*dx+x*dy=0',0,1,true], ['y*dx+x*dy=0',0,0,false], ['(x+y)dy-y*dx=0',-1,1,true],
  ['dx/dy=exp(y)+x',-1,0,true], ["y'=1/(x+y)",-1,1,false], ['dy/dx=1/x',0,1,false],
  ['dx+x*dy=1',0,2,false], ['dx*dy=0',2,1,false]]) {
  const ode=read(eq);check('vertical tangent '+eq+' at '+[x,y],ode.ok && ode.verticalAt(x,y)===vertical,ode.ok && ode.verticalAt(x,y));
}

/* ---- two exercises that the page could not read until 2026-12-28 ---- */
slope('(2x^2y+xy^2)*y\' = 2x*y^2 + y^3 + x^4*cosx*e^(-y/x)', (x, y) => (2 * x * y * y + y ** 3 + x ** 4 * cos(x) * exp(-y / x)) / (2 * x * x * y + x * y * y));
slope("y'=(1-cos(xy))*exp(sin(xy))", (x, y) => (1 - cos(x * y)) * exp(sin(x * y)));

/* ---- products and functions without signs ---- */
slope("y' = 2x^2y", (x, y) => 2 * x * x * y);
slope("y' = x(y+1)", (x, y) => x * (y + 1));
slope("y' = (x+1)(y-2)", (x, y) => (x + 1) * (y - 2));
slope("y' = y(x+1)", (x, y) => y * (x + 1));
slope("y' = xcosy", (x, y) => x * cos(y));
slope("y' = sin2x", (x) => sin(2 * x));
slope("y' = 3sin 2x cos y", (x, y) => 3 * sin(2 * x) * cos(y));
slope("y' = sin^2 x + sin x^2", (x) => sin(x) ** 2 + sin(x * x));
slope("y' = ln|x|/y", (x, y) => log(abs(x)) / y);
slope("y' = e^x y", (x, y) => exp(x) * y);
slope("y' = e^-x^2", (x) => exp(-x * x));
slope("y' = -x^2", (x) => -x * x);
slope("y' = 1/2x", (x) => x / 2);
slope("y' = xsinhx + arctan y", (x, y) => x * sinh(x) + atan(y));
slope("y' = y^(2/3) - (x-3)^(1/3)", (x, y) => cbrt(y) ** 2 - cbrt(x - 3));
slope("y' = 5e-3 y + .5", (x, y) => 0.005 * y + 0.5);
slope("tan(x)*y", (x, y) => tan(x) * y);
slope("y' = Sin(X)*Y", (x, y) => sin(x) * y);
slope("DY/DX = SIN(X)*Y", (x, y) => sin(x) * y);
slope("Dy/dx = x*y", (x, y) => x * y);
slope("Solve: y' = x + y", (x, y) => x + y);

/* ---- every way to write the derivative ---- */
for (const t of ["y' = xy", 'y\u2032 = xy', 'dy/dx = xy', 'dy = xy dx', 'xy dx - dy = 0', "y' - xy = 0", "2y' = 2xy", '\\frac{dy}{dx} = xy', '\\dot{y} = xy', "y'(x) = x y(x)", 'dx/dy = 1/(xy)', 'xy', "y^{\\prime}=xy", "x' = 1/(xy)"]) slope(t, (x, y) => x * y);
slope('(x+y)dx + (x-y)dy = 0', (x, y) => -(x + y) / (x - y));
slope("(y')^2 = 4y", (x, y) => 2 * sqrt(y));
check('the slope 0 of sqrt(y\') = 0 and of sqrt(y\') = y on the x axis', read("sqrt(y') = 0").slope(0, 1) === 0 && read("sqrt(y') = y").slope(2, 0) === 0 && Math.abs(read("sqrt(y') = y").slope(2, 2) - 4) < 1e-6);
slope("y = xy' + (y')^3", (x, y) => read("y = xy' + (y')^3").slope(x, y));
check("y = xy' + (y')^3 satisfies itself", PLACES.every(([x, y]) => { const r = read("y = xy' + (y')^3"), m = r.slope(x, y); return abs(x * m + m ** 3 - y) < 1e-6; }));

/* ---- LaTeX and signs from other keyboards ---- */
slope('y\' = \\frac{y}{x} + \\sqrt{1+y^{2}}\\,\\cos x', (x, y) => y / x + sqrt(1 + y * y) * cos(x));
slope('$$y\' = \\left(1-\\cos\\left(xy\\right)\\right)e^{\\sin xy}$$', (x, y) => (1 - cos(x * y)) * exp(sin(x * y)));
slope('y\u2019 = x\u00b2 \u2212 2\u00b7y\u00b3 \u00f7 \u221a(x)', (x, y) => x * x - 2 * y ** 3 / sqrt(x));
slope("y' = 0,5x", (x) => 0.5 * x);
slope("y' = \u03c0 sin(\u03c0 x)", (x) => PI * sin(PI * x));

/* ---- conditions, constants, other letters ---- */
slope("y' = x + y, y(0) = 1", (x, y) => x + y, { initial: [[0, 1]] });
slope("y' = x + y; y(pi/2) = -1/2", (x, y) => x + y, { initial: [[PI / 2, -0.5]] });
slope('\\begin{cases} y\' = xy \\\\ y(1) = e \\end{cases}', (x, y) => x * y, { initial: [[1, E]] });
slope("y' = ay - by^2, a = 2", (x, y) => 2 * y - y * y, { constants: { a: 2, b: 1 } });
slope("z' = 2tz", (x, y) => 2 * x * y, { renamed: { z: 'y', t: 'x' } });
slope('dP/dt = kP(1-P/K), K = 4', (x, y) => y * (1 - y / 4), { constants: { k: 1, K: 4 }, renamed: { P: 'y', t: 'x' }, plain: 'dy/dx = k*y*(1 - y/K)' });
slope('dT/dt = -k(T - T_0), T_0 = 20, T(0) = 100', (x, y) => -(y - 20), { constants: { k: 1, T_0: 20 }, initial: [[0, 100]] });
slope("T' = -k(T-T0), T0=20", (x, y) => -(y - 20), { constants: { k: 1, T_0: 20 } });
slope('dN/dt = rN(t) - H', (x, y) => y - 1, { constants: { r: 1, H: 1 } });
slope("m v' = m g - k v", (x, y) => 1 - y, { constants: { m: 1, g: 1, k: 1 } });
slope("R Q' + Q/C = E", (x, y) => 1 - y, { constants: { R: 1, c: 1, E: 1 } });      // C is kept for the constant of integration
slope("y' = E^x", (x) => exp(x));
slope("P' = p(1-p)", (x, y) => y * (1 - y));                                       // the phone made the first letter a capital
slope("y' = \\lambda_1 y - \\alpha", (x, y) => y - 1, { constants: { lambda_1: 1, alpha: 1 } });
slope('y\' = \\frac{y}{x} \\qquad (x > 0)', (x, y) => y / x);

/* ---- what cannot be read is said, never guessed ---- */
function refused(text, words, unknown) {
  const r = read(text);
  check('refused: ' + text, !r.ok && words.test(r.error) && !!r.unknown === unknown, show(r) + ' unknown=' + r.unknown);
}
refused("y' = x2 + y2", /Is "x2" a power/, false);
refused("y' = e2x", /Is "e2" a power/, false);
refused("y'' + z' = 0", /one unknown/, false);
refused('x^2 + y^2 = 1', /no y' in this equation/, false);
refused("y' = x/", /ends too soon/, false);
refused("y' = (x+1", /not closed/, false);
refused("y' = x = 3", /more than one =/, false);
refused("y' = xy, y' = x", /two equations/, false);
refused("y' = tx + y", /three letters/, false);
refused("y' = Cx + c", /C and a c/, false);
refused("y' = \\log_2 x", /base 2/, true);
refused("y' = erf(x)", /I do not know "erf"/, true);          // unknown: somebody else may know it
refused("y' + p(x)y = q(x)", /function p/, true);
refused('tell me a story', /I do not know "tell"/, false);     // no equation at all: nobody is asked
refused('', /Type an equation/, false);

/* ---- one equation, one key ---- */
const same = [["y' = 2x^2y", '2*x^2*y', 'dy = 2x\u00b2y dx', '\\frac{dy}{dx}=2x^{2}y', "y'/2 = x^2 y"], ['y dx - x dy = 0', "-xy' + y = 0", "y' = y/x"], ["y' = ay", "y' = a*y, a = 3", "a y = y'"], ["(y')^2 = 4y", "(y')^2=4*y", "y'*y' = 4y", "2(y')^2 - 8y = 0"],
  ["y = xy' + (y')^2", "(y')^2 + x*y' - y = 0", "2y = 2xy' + 2(y')^2", "y^2 = y(xy' + (y')^2)"], ["y'(y' - x) = 0", "(y')^2 = xy'"], ["y' = e^{y'} - x", "y'=e^(y')-x"]];
for (const group of same) { const keys = group.map((t) => read(t).key()); check('one key: ' + group.join('  |  '), keys.every((k) => k && k === keys[0]), keys.join(' ')); }
const others = ["(y')^2 = 4y", "y' = 2sqrt(y)", "y'(y' - 2x) = 0", "y' = 2x", "(y')^3 = 4y", "y' = e^{y'}", "y' = y", "y' = ay", "y' = by", "y' = 2y", "y' = y + 1e-3", "y' = xy", "y' = x + y", "y' = y/x", "y' = -y/x", "y' = k*P", "y' = sin x", "y' = sin y"];
check('other equations have other keys', new Set(others.map((t) => read(t).key())).size === others.length, others.map((t) => read(t).key()).join(' '));

/* ---- what is read can be read again, and means the same ---- */
for (const t of ["y' = -x^2 - (-y)", "y' = x - (y - 1)", "y' = x/(y/2)", "y' = (x/y)/2", "y' = (x+1)^(-2)", "y' = 2^-x", "y' = (-x)^2", "y' = sin(x)^2 cos y", "y' = |x - y| sqrt(x)", 'dT/dt = -k(T - T_{env})', "(y')^2 = x + y", "y' = x^(y+1)", "y' = -(x+y)*2", '(x^2 - y^2)dx + 2xy dy = 0', "y' = \\sqrt[3]{x+y}", "y' = lg x + y"]) {
  const a = read(t), b = a.ok ? read(a.plain) : a, c = a.ok ? read(a.tex) : a;
  check('written in plain signs and read again: ' + t, b.ok && b.key() === a.key(), show(a) + ' -> ' + show(b));
  check('written in LaTeX and read again: ' + t, c.ok && c.key() === a.key(), a.tex + ' -> ' + show(c));
}

for (const [input] of cases) {
  const r = read(input);
  check('higher-order reading: ' + input, r.ok && r.order >= 2 && !('slope' in r), show(r));
  if (r.ok) for (const display of [r.plain, r.tex]) {
    const other = read(display);
    check('higher-order display round trip: ' + display, other.ok && other.key() === r.key(), show(other));
  }
}
// The ways phones and Indian textbooks write it.
for (const [typed, meant] of [
  ['y" + 4y = sin 2x', "y''+4y=sin(2x)"], ['y\u201d + 4y = sin 2x', "y''+4y=sin(2x)"], ['x^2 y" - 2x y\' + 2y = x^3', "x^2 y''-2x y'+2y=x^3"],
  ['y_2 - 3y_1 + 2y = e^x', "y''-3y'+2y=e^x"], ['x^2y_{2} + xy_{1} + y = 0', "x^2 y''+x y'+y=0"], ['y\u2082 + 9y = 0', "y''+9y=0"], ['y_1 = x + y', "y'=x+y"],
  ['y^iv - 16y = 0', "y''''-16y=0"], ['y^(iv) - 16y = 0', "y''''-16y=0"], ['y^{(iv)} - 16y = 0', "y''''-16y=0"],
]) {
  const r = read(typed);
  check('typed ' + typed.replace(/[^\x00-\x7f]/g, '?') + '  is  ' + meant, r.ok && r.key() === read(meant).key(), show(r));
}
for (const typed of ["y''+2y'+5y=0 , y(0)=1 and y'(0)=0", "y''+2y'+5y=0 with y(0) = 1, y'(0) = 0", "y''+2y'+5y=0, given that y(0)=1 and y'(0)=0", "y''+2y'+5y=0 where y(0)=1; y'(0)=0"]) {
  const r = read(typed);
  check('conditions behind a word: ' + typed, r.ok && JSON.stringify(r.conditions) === JSON.stringify(read("y''+2y'+5y=0, y(0)=1, y'(0)=0").conditions), show(r));
}
{ const r = read("y' = x + y with y(0) = 1"); check('a condition behind a word, first order', r.ok && String(r.initial) === '0,1', show(r)); }
{ const r = read("y' = y_1*x"); check('an index beside a written derivative stays a constant', r.ok && Object.keys(r.constants).length === 1, show(r)); }

const oscillator = read("y''+4y=0");
check('a change in residual units keeps the equation key', read("1e-15*(y''+4y)=0").key() === oscillator.key(), '');
check('a vanishing leading coefficient has its own key', read("x*(y''+4y)=0").key() !== oscillator.key(), '');
check('mixed D and prime notation', read("D^2y+y'=0").key() === read("y''+y'=0").key(), '');
for (const s of ["y''(x)", 'd2y/dx2', 'd^2y/dx^2', '\\frac{d^2y}{dx^2}', '\\ddot{y}', 'D^2 y', 'y^(2)', 'y^{(2)}']) {
  const r = read(s + '+4y=0');
  check(s + ' has the same residual and key', r.ok && r.key() === oscillator.key() && r.residual(2, [3, 8, -12]) === 0, show(r));
}
for (let n = 2; n <= 8; n++) {
  const p = read('y' + "'".repeat(n) + '=x'), t = read('y^{(' + n + ')}=x');
  check('order ' + n + ' derivative', p.order === n && t.ok && p.key() === t.key(), show(p));
}
for (const [lhs, rhs] of [
  ['(D - 1)^2 (D + 2)y', "y'''-3y'+2y"], ['(x^2 D^2 - x D + 1)y', "x^2*y''-x*y'+y"],
  ['m\\ddot x+c\\dot x+kx', "m*y'' + c*y' + k*y"],
]) {
  const p = read(lhs + '=0'), t = read(rhs + '=0');
  check('operator or renamed form: ' + lhs, p.ok && t.ok && p.key() === t.key(), show(p));
}
const bc = read("y''+4y=0, y(0)=0, y(pi/4)=1, y'(0)=2");
const symbolic = read("(D^2+a^2)y=cos(b*x)");
check('symbolic frequencies use independent alphabetical values', symbolic.constants.a === 2 && symbolic.constants.b === 3 &&
  Object.keys(symbolic.givenConstants).length === 0, show(symbolic));
const mixed = read("y''+k*y=a+b+c+d+f, k=3");
const capitals = read("y''+Z*y=a");
check('case does not move a later letter ahead of a',capitals.testValues?.a===2 && capitals.testValues?.Z===3,show(capitals));
check('assigned values are skipped by all five checker parameters',
  JSON.stringify(mixed.testValues) === JSON.stringify({a:2,b:5,c:7,d:11,f:13}) && mixed.givenConstants.k === 3, show(mixed));
check('typed derivative and boundary data', JSON.stringify(bc.conditions) === JSON.stringify([
  { d: 0, x: 0, value: 0 }, { d: 0, x: Math.PI / 4, value: 1 }, { d: 1, x: 0, value: 2 }]), show(bc));
refused('(D+1)(x D+1)y=0', /product rule/, false);
refused("y''=z(x)", /one unknown/, false);
refused('\\partial^2 u/\\partial x^2=0', /ordinary differential/, false);
refused("y''=0; z''=0", /one unknown/, false);
refused("y^(9)=x", /through 8/, false);
for (const [a,b] of [['p^2-5p+6=0', "(y')^2-5y'+6=0"], ['y=px+a/p', "y=y'x+a/y'"],
  ["y'=tan^-1 y", "y'=atan(y)"], ["y'=sin^{-1}(x)", "y'=asin(x)"]]) {
  check(a, read(a).key() === read(b).key(), show(read(a)));
}
check('p stays a parameter beside dy/dx', read('dy/dx=p*x').constants.p === 1, '');
console.log((failed ? '\nFAILED: ' + failed : '\nALL PASS') + '   (' + passed + ' checks)');
process.exit(failed ? 1 : 0);
