// node test/solution-check.test.mjs
// The numeric checker must accept true solutions and refuse wrong ones - a checker that
// passes everything is worse than none. Every case below names what it must say.
import '../solution-check.js';
import '../equation-reader.js';
import { cases, family, zeroEndpoints, resonantEndpoints } from './higher-cases.mjs';
import {ordinaryAiry,legendre,frobenius,besselHalf,seriesAnswer} from './series-cases.mjs';
import {readFileSync} from 'node:fs';

const { compile, verify } = globalThis.DFCheck;
let failed = 0;
function expect(name, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)));
}
const explicit = (f) => ({ slope: f, residual: (x, y, m) => m - f(x, y) });
const view = { xmin: -5, xmax: 5 };
const integral=compile('int0(exp(t),x)',['x']);
for(const x of [-2,0,2]) expect('oriented quadrature at '+x,Math.abs(integral({x})-Math.expm1(x))<1e-11,true);
for(const src of ['int0(x+t,x)','int0(int0(t,t),x)','int0(t,t)','int0(t,x)+t']) {
  let refused=false;try {compile(src,['x']);} catch {refused=true;}
  expect('quadrature scope '+src,refused,true);
}
expect('singular quadrature interval',Number.isNaN(compile('int0(1/(t-0.5),x)',['x'])({x:1})),true);
for(const [sign,status] of [['+','verified'],['-','mismatch']]) {
  const eq=globalThis.DFRead.read("y'+3*x^2*y=1");
  const result=verify(eq,{has_closed_form:false,general_solution:{},quadrature_solution:{C_of_x_and_y:'exp(x^3)*y'+sign+'int0(-exp(t^3),x)'}},[[0,1],[1,.2]],view);
  expect('quadrature solution with sign '+sign,result.status,status);
}
const three = [[0, 1], [0, 2], [0, -1]];
const sol = (C_of_x_and_y, y_of_x_and_C, singular = []) =>
  ({ general_solution: { C_of_x_and_y, y_of_x_and_C }, singular_solutions: singular.map((y_of_x) => ({ y_of_x })) });
const show = (v) => v.points.map((p) => p.verdict + (p.implicit && p.implicit.ratio ? '(' + p.implicit.ratio.toFixed(1) + ')' : '')).join(' ');

// ---- the parser
const val = (s, env, vars = ['x', 'y', 'C']) => compile(s, vars)(env);
expect('parser: precedence', val('1 + 2*3^2', {}), 19);
expect('parser: -x^2 is -(x^2)', val('-x^2', { x: 3 }), -9);
expect('parser: 2^-1', val('2^-1', {}), 0.5);
expect('parser: x^2^3 is x^(2^3)', val('x^2^3', { x: 2 }), 256);
expect('parser: implicit product 2x(y+1)', val('2x(y+1)', { x: 3, y: 4 }), 30);
expect('parser: functions', Math.abs(val('ln(abs(x)) + exp(0) + sqrt(4)', { x: -Math.E }) - 4) < 1e-12, true);
expect('parser: constants', Math.abs(val('sin(pi/2) + e', {}) - (1 + Math.E)) < 1e-12, true);
expect('parser: 2e is 2*e, 1e3 is 1000', val('2e + 1e3', {}), 2 * Math.E + 1000);
for (const evil of ['alert(1)', 'x; y', 'constructor', 'x.y', 'window', '(function(){})()', 'x = 1', 'y`1`', 'globalThis', '[1]', '"a"', 'fetch(x)', 'Math.sin(x)', '']) {
  let threw = false;
  try { compile(evil, ['x', 'y']); } catch { threw = true; }
  expect('parser refuses ' + JSON.stringify(evil), threw, true);
}

// ---- true solutions
let v = verify(explicit((x, y) => 2 * x * (x * x + y)), sol('(y + x^2 + 1)*exp(-x^2)', 'C*exp(x^2) - x^2 - 1'), three, view);
expect("y' = 2x(x^2+y), true formula  [" + show(v) + ']', v.status, 'verified');
expect('   its slope check holds at all three points', v.points.every((p) => p.slope && p.slope.ok), true);
expect('   its explicit form holds too', v.points.every((p) => p.explicit && p.explicit.verdict === 'ok'), true);

v = verify(explicit((x, y) => y * y), sol('x + 1/y', '1/(C - x)', ['0']), [[0, 1], [0, 2], [0, -1], [0, 0]], view);
expect("y' = y^2 with singular y = 0  [" + show(v) + ']', v.status, 'verified');
expect('   the point (0,0) is recognised as lying on the singular solution', v.points[3].onSingular, 0);
expect('   the singular solution satisfies the equation', v.singular[0].verdict, 'ok');

v = verify(explicit((x, y) => (y * y - x) / (2 * x * y)), sol('y^2/x + ln(abs(x))', 'sqrt(x*(C - ln(abs(x))))'), [[1, 1], [1, 2], [2, -1]], view);
expect("y' = (y^2-x)/(2xy), implicit solution  [" + show(v) + ']', v.status, 'verified');
expect('   the lower branch passes although y(x) gives the upper branch only', v.points[2].verdict, 'ok');

v = verify(explicit((x, y) => -x / y), sol('x^2 + y^2', null), three, view);
expect("y' = -x/y, circles, vertical tangents on the way  [" + show(v) + ']', v.status, 'verified');

v = verify(explicit((x, y) => y * (1 - y)), sol('y/(1 - y)*exp(-x)', '1/(1 + exp(-x)/C)', ['0']), [[0, 0.5], [0, 2], [0, -1]], view);
expect("logistic y' = y(1-y)  [" + show(v) + ']', v.status, 'verified');

v = verify(explicit((x, y) => -Math.tan(x) * y + x * Math.sin(2 * x)), sol('y/cos(x) + 2*x*cos(x) - 2*sin(x)', 'C*cos(x) - 2*x*cos(x)^2 + 2*sin(x)*cos(x)'), three, view);
expect("y' + tan(x) y = x sin(2x), the page's own example  [" + show(v) + ']', v.status, 'verified');

v = verify(explicit((x, y) => y + x), sol(null, 'C*exp(x) - x - 1'), three, view);
expect("y' = y + x, only y(x) given  [" + show(v) + ']', v.status, 'verified');

// Clairaut y = x y' + (y')^2: general solution y = Cx + C^2, singular solution y = -x^2/4.
const clairaut = { slope: (x, y) => { const d = x * x + 4 * y; return d < 0 ? NaN : (-x + Math.sqrt(d)) / 2; }, residual: (x, y, m) => x * m + m * m - y };
v = verify(clairaut, sol('(-x + sqrt(x^2 + 4*y))/2', 'C*x + C^2', ['-x^2/4']), [[0, 1], [1, 2], [-1, 3]], view);
expect("Clairaut y = x y' + y'^2  [" + show(v) + ']', v.status, 'verified');
expect('   its envelope y = -x^2/4 satisfies the equation', v.singular[0].verdict, 'ok');

// ---- wrong solutions must be caught
v = verify(explicit((x, y) => 2 * x * (x * x + y)), sol('(y + x^2 - 1)*exp(-x^2)', 'C*exp(x^2) - x^2 + 1'), three, view);
expect("y' = 2x(x^2+y), sign error  [" + show(v) + ']', v.status, 'mismatch');

v = verify(explicit((x, y) => y + x), sol('(y + x + 1.01)*exp(-x)', 'C*exp(x) - x - 1.01'), three, view);
expect("y' = y + x, constant off by 0.01  [" + show(v) + ']', v.status, 'mismatch');

v = verify(explicit((x, y) => y * y), sol('x - 1/y', '1/(x - C)'), three, view);
expect("y' = y^2, wrong sign in the general solution  [" + show(v) + ']', v.status, 'mismatch');

v = verify(explicit((x, y) => y * y), sol('x + 1/y', '1/(C - x)', ['1']), three, view);
expect("y' = y^2, a 'singular solution' y = 1 that is none", v.singular[0].verdict, 'bad');
expect('   and the whole result is not called verified', v.status, 'partly');

v = verify(explicit((x, y) => -x / y), sol('x^2 - y^2', null), three, view);
expect("y' = -x/y, hyperbolas instead of circles  [" + show(v) + ']', v.status, 'mismatch');

// ---- a formula that says nothing must not pass for one that is right
v = verify(explicit((x, y) => y), sol('0', null), three, view);
expect("y' = y with the 'solution' C = 0, true of every point  [" + show(v) + ']', v.status, 'unverified');
expect('   and the reason is given', /flat/.test(v.points[0].why), true);

v = verify(explicit((x, y) => y), sol('abs(y)/y', null), three, view);
expect("y' = y with C = abs(y)/y, constant on each half plane  [" + show(v) + ']', v.status, 'unverified');

v = verify(explicit((x, y) => y + x), sol('1e-9*(y + x + 1.01)*exp(-x)', null), three, view);
expect("y' = y + x, the wrong formula made a billion times smaller  [" + show(v) + ']', v.status, 'mismatch');

v = verify(explicit((x, y) => y + x), sol('1e-9*(y + x + 1)*exp(-x)', null), three, view);
expect("y' = y + x, the right formula made a billion times smaller  [" + show(v) + ']', v.status, 'verified');

v = verify(explicit((x, y) => 2 * x * y), sol('y*exp(-x^2)', 'C*exp(x^2)'), [[3, 1], [4, 2], [-4, -1]], view);
expect("y' = 2xy far from the origin, where the formula is tiny  [" + show(v) + ']', v.status, 'verified');
expect('   every point is decided there, on the finer step where the usual one is not reliable', v.points.map((p) => p.verdict + '@' + p.implicit.h).join(' '), 'ok@0.02 ok@0.005 ok@0.005');
v = verify(explicit((x, y) => 2 * x * y), sol('y*exp(-x^2) + 0.001*x', null), [[3, 1], [4, 2], [-4, -1]], view);
expect("   and a wrong formula is still caught there  [" + show(v) + ']', v.status, 'mismatch');

v = verify(explicit((x, y) => y + x), sol('(y + x + 1)*exp(-x)', 'C*exp(x) - x + 1'), three, view);
expect("y' = y + x, right when solved for C, wrong when solved for y  [" + show(v) + ']', v.status, 'unverified');
expect('   and each point says which form failed', v.points.every((p) => /solved for y does not/.test(p.why)), true);

// ---- where uniqueness fails, two solutions pass through one point (the first real solution, 2026-12-28)
const root = explicit((x, y) => Math.sqrt(Math.abs(y)));
const rootC = 'x-sqrt(2*(abs(y)+y))+sqrt(2*(abs(y)-y))', rootY = '(x-C)*abs(x-C)/4';
v = verify(root, sol(rootC, rootY, ['0']), [[0, 1], [0, -1], [1, 0]], view);
expect("y' = sqrt|y|, the point (1,0) lies on y = 0 and on the general solution  [" + show(v) + ']', v.status, 'verified');
expect('   the point (1,0) is reported as lying on the singular solution', v.points[2].onSingular, 0);
v = verify(root, sol(rootC, rootY), [[0, 1], [0, -1], [1, 0]], view);
expect('   without the singular solution the same point still counts against it  [' + show(v) + ']', v.status, 'partly');
v = verify(root, sol(rootC, rootY, ['1']), [[0, 1], [0, -1], [1, 0]], view);
expect('   and a wrong singular solution excuses nothing  [' + show(v) + ']', v.status, 'partly');
v = verify(root, sol('x - y', 'x - C', ['0']), [[0, 1], [0, -1], [1, 0]], view);
expect('   a wrong general solution is not saved by a right singular one  [' + show(v) + ']', v.status, 'mismatch');
v = verify(root, sol(rootC, rootY, ['0']), [[1, 0], [2, 0]], view);
expect('   only points on the singular solution: the general formula was not tested  [' + show(v) + ']', v.status, 'unverified');
v = verify(explicit((x, y) => y * y), sol(null, null, ['0']), [[0, 0]], view);
expect('   no general formula at all: a right singular solution alone verifies nothing  [' + show(v) + ']', v.status, 'unverified');

// ---- the slope is looked at twice: at the point, and further along its curve
v = verify(explicit((x, y) => -Math.tan(x) * y + x * Math.sin(2 * x)), sol('y/cos(x) + 2*x*cos(x) - 2*sin(x)', null), three, view);
expect('second slope sample: away from x = 0, and it holds', v.points.every((p) => p.slopeAlong && p.slopeAlong.ok && Math.abs(p.slopeAlong.x) > 0.5 && Math.abs(p.slopeAlong.equation) > 0.01), true);
v = verify(explicit((x, y) => y + x), sol(null, 'C*exp(x) - x - 1'), three, view);
expect('only y(x) given: both slope samples exist and hold', v.points.every((p) => p.slope && p.slope.ok && p.slopeAlong && p.slopeAlong.ok), true);
v = verify(explicit((x, y) => y + x), sol(null, 'C*exp(x) - x + 1'), three, view);
expect('only y(x) given and wrong: the slope differs, and the point is bad', v.points.every((p) => p.slope && !p.slope.ok && p.verdict === 'bad'), true);
expect('   the formulas that were tested are reported', JSON.stringify(v.formulas), JSON.stringify({ C: null, y: 'C*exp(x) - x + 1' }));

// ---- arctan(y/x) jumps where the curve crosses x = 0: the formula is right on each side of it
const spiral = explicit((x, y) => (x + y) / (x - y));             // arctan(y/x) - ln(x^2 + y^2)/2 = C
const near = [[0.5, 1.2], [-0.4, 1], [0.3, -1.5], [2, 0.5], [1, 0.2]];
v = verify(spiral, sol('arctan(y/x) - ln(x^2 + y^2)/2', null), near, view);
expect('a true formula with a jump is not called wrong', v.status + ' ' + v.points.every((p) => p.verdict !== 'bad'), 'verified true');
v = verify(spiral, sol('arctan(y/x) - ln(x^2 + y^2)/3', null), near, view);
expect('a wrong formula with the same jump is', v.status, 'mismatch');
v = verify(explicit((x, y) => 2 * Math.abs(x)), sol('y - x^2', null), [[0.5, 1], [0.3, 2], [0.4, -1]], view);
expect('a formula that is right for x > 0 and wrong for x < 0 is found out by a curve that crosses 0', v.points.some((p) => p.verdict === 'bad'), true);
v = verify(explicit((x, y) => y / x), sol('y/x', null), [[0.5, 1], [-0.5, 2], [1, -1]], view);
expect('a formula that ends at x = 0, like the equation itself', v.status, 'verified');

// ---- an equation with two slopes at a point: the formula is put into the equation itself
const twoSlopes = { slope: (x, y) => (-x + Math.sqrt(x * x + 4 * y)) / 2, residual: (x, y, m) => m * m + x * m - y, several: true };
const places = [[0.4, 1.3], [-0.9, 0.6], [1.7, 2.1], [0.3, 0.4]];
v = verify(twoSlopes, sol(null, 'C*x + C^2', ['-(x^2)/4']), places, view);
expect("y = xy' + (y')^2: C x + C^2 and its envelope", v.status + ' ' + v.points.every((p) => p.verdict === 'ok' && p.slope.ok) + ' ' + v.singular[0].verdict, 'verified true ok');
v = verify(twoSlopes, sol('(-x - sqrt(x^2 + 4*y))/2', null), places, view);
expect('   the other of its two slopes is as good', v.status, 'verified');
v = verify(twoSlopes, sol(null, 'C*x + C^3'), places, view);
expect('   C x + C^3 is wrong', v.status, 'mismatch');
v = verify(twoSlopes, sol('y - x^2', null), places, view);
expect('   and so is y - x^2 = C', v.status, 'mismatch');
const square = { slope: (x, y) => 2 * Math.sqrt(y), residual: (x, y, m) => m * m - 4 * y, several: true };
v = verify(square, sol(null, '(x + C)^2', ['0']), [[1, 1], [0, 2], [-1, 0.5]], view);
expect("(y')^2 = 4y: (x + C)^2 and 0", v.status + ' ' + v.singular[0].verdict, 'verified ok');
v = verify(square, sol(null, '(x + C)^2/2'), [[1, 1], [0, 2], [-1, 0.5]], view);
expect('   half of it is wrong', v.status, 'mismatch');

// ---- formulas that cannot be read are never run, and never called verified
v = verify(explicit((x, y) => y), sol('alert(1)', 'fetch(x)'), three, view);
expect('unreadable formulas -> unverified, with the reason kept', v.status + '/' + v.problems.length, 'unverified/2');

v = verify(explicit((x, y) => y), sol(null, null), three, view);
expect('no closed form -> unverified', v.status, 'unverified');

const higher = (text, f, p) => verify(DFRead.read(text), family(f, p), three, view);
for (const example of [ordinaryAiry,legendre,frobenius,besselHalf]) {
  const ode=DFRead.read(example.equation), test=s=>verify(ode,s,[],view);
  const good=test(seriesAnswer(example));
  expect('correct series '+example.equation+' '+good.why,good.status,'verified');
  expect('sample each defined side '+example.equation,good.samples,example.roots ? 3 : 6);
  for (let basis=0;basis<2;basis++) for (let power=0;power<=example.degree;power++) {
    const bad=test(seriesAnswer(example,{basis,power}));
    expect('altered series coefficient '+example.equation+' C'+(basis+1)+' power '+power,bad.status,'mismatch');
  }
}
const translated={...ordinaryAiry,about:2,equation:"y''+(x-2)*y=0"};
expect('series at a nonzero ordinary point',verify(DFRead.read(translated.equation),seriesAnswer(translated),[],view).status,'verified');
const airyIVP=seriesAnswer(ordinaryAiry);
airyIVP.particular_solution={how_many:'one',y_of_x:'1-x^3/6+x^6/180',latex:''};
expect('ordinary series certifies initial derivatives at its centre',verify(DFRead.read("y''+x*y=0,y(0)=1,y'(0)=0"),airyIVP,[],view).status,'verified');
expect('a local truncated series cannot set a remote boundary value',verify(DFRead.read("y''+x*y=0,y(1)=1"),airyIVP,[],view).status,'unverified');
function givenSeries(eq,f,N=6) {
  const s=family(f);s.general_solution.series={about:0,through_power:N};s.has_closed_form=false;
  return verify(DFRead.read(eq),s,[],view);
}
expect('two exact polynomial solutions have a rounding-zero remainder',givenSeries("y''=0",'C1+C2*x').status,'verified');
expect('logarithmic Frobenius pair at a repeated root',givenSeries("x^2*y''+x*y'=0",'C1+C2*ln(abs(x))').status,'verified');
expect('a lone named function is not a power series',givenSeries("y''+x*y=0",'C1*cos(x)+C2*sin(x)').status,'unverified');
expect('independence is required for a series',givenSeries("y''=0",'C1+C2').status,'unverified');
expect('do not pass a short series under a high truncation claim',givenSeries("y''+x*y=0",'C1*(1-x^3/6)+C2*(x-x^4/12)').status,'mismatch');
expect('minimum supplied series degree',givenSeries("y''=0",'C1+C2*x',5).status,'unverified');
const nonlinear='C1*(1+C2*x+(C2*x)^2+(C2*x)^3+(C2*x)^4+(C2*x)^5+(C2*x)^6)';
expect('ordinary nonlinear residual by Taylor composition',givenSeries("y*y''-2*(y')^2=0",nonlinear).status,'verified');
const harmonic = 'C1*cos(x)+C2*sin(x)';
function countBoundary(eq, general, how_many, y_of_x) {
  return verify(DFRead.read(eq), {...family(general), particular_solution:{how_many,y_of_x,latex:''}}, [],view);
}
for (const [eq,general,count,p,rank,augmented] of [
  ["y''+y=0,y(0)=0,y(pi)=0",harmonic,'infinitely many','C2*sin(x)',1,1],
  ["y''+y=0,y(0)=0,y(pi)=1",harmonic,'none',null,1,2],
  ["y''+y=0,y(0)=0,y'(0)=1",harmonic,'one','sin(x)',2,2],
  ["y'''=0,y'(1)=2",'C1+C2*x+C3*x^2','infinitely many','C1+2*x+C3*(x-1)^2',1,1],
  ["y'''=0,y(0)=0,y(0)=1",'C1+C2*x+C3*x^2','none',null,1,2],
  ["y''=-2,y(0)=0,y(2)=0",'C1+C2*x-x^2','one','2*x-x^2',2,2],
  ["y''+y=0,y(0)=0,y(pi)=0",'1e-12*C1*cos(x)+1e-14*C2*sin(x)','infinitely many','C1*sin(x)',1,1],
  ["y''+y=0,y(0)=0,y(pi)=0",'C1*cos(x)+C2*sin(x)+sin(x)','infinitely many','C2*sin(x)',1,1],
]) {
  const v=countBoundary(eq,general,count,p);
  expect('boundary ranks for '+eq+' '+general,[v.status,v.howMany,v.conditionRank,v.augmentedRank].join('/'),['verified',count,rank,augmented].join('/'));
}
const resonant="y''+y=0,y(0)=0,y(pi)=0";
for (const [count,p] of [['one','0'],['infinitely many','0'],['none',null]]) {
  expect('reject unsupported count or lost free parameter '+count,countBoundary(resonant,harmonic,count,p).status,'mismatch');
}
expect('a nonlinear parameterization cannot certify multiplicity',
  countBoundary(resonant,'C1*cos(x)+C2^3*sin(x)','infinitely many','C2*sin(x)').status,'unverified');
expect('nonlinear ODE branches cannot provide a linear uniqueness proof',
  countBoundary("(y'')^2=4,y(0)=0,y'(0)=0",'C1+C2*x+x^2','one','x^2').status,'unverified');
expect('a claimed none still requires a literal null formula',countBoundary(resonant,harmonic,'none','0').status,'unverified');
expect('nearly dependent data can leave rank numerically undecided',
  countBoundary("y''=0,y(0)=0,y(0.000000000001)=0",'C1+C2*x','one','0').status,'unverified');
expect('a tiny nonzero interval cannot be certified as duplicate data',
  countBoundary("y''=0,y(0)=0,y(0.0000000000000001)=0",'C1+C2*x','infinitely many','C2*x').status,'unverified');
expect('an endpoint close to pi is not snapped to a resonance',
  countBoundary("y''+y=0,y(0)=0,y(3.141592653589794)=0",harmonic,'infinitely many','C2*sin(x)').status,'unverified');
for (const [eq, right, wrong, p] of cases) {
  const good = higher(eq, right, p), bad = higher(eq, wrong, p);
  expect(eq + ' complete family', [good.status, good.samples, good.choices, good.wronskianAt !== null].join('/'), 'verified/12/4/true');
  expect(eq + ' counterexample at recorded x', bad.status === 'mismatch' && Number.isFinite(bad.x), true);
}
for (const f of ['0', 'C1*cos(x)', '(C1+C2)*cos(x)', 'exp(C1*C2)*sin(x)']) {
  expect('dependent constants: ' + f, higher("y''+y=0", f).status, 'unverified');
}
expect('condition can fail even when ODE holds', higher(cases[13][0], cases[13][1], '2*sin(2*x)').x, Math.PI/4);
expect('the derivative condition is checked', higher(cases[12][0], cases[12][1], cases[12][3] + '+sin(x)').status, 'mismatch');
for (const [eq, general, , conditioned] of [zeroEndpoints, resonantEndpoints]) {
  expect(eq + ' checks both endpoints', higher(eq, general, conditioned).conditionsChecked, 2);
}
const missedEndpoint = higher(zeroEndpoints[0], zeroEndpoints[1], '-x^2');
expect('a valid ODE solution can miss the endpoint at pi', missedEndpoint.status === 'mismatch' && missedEndpoint.x === Math.PI, true);
expect('the free boundary constant must respect the first endpoint', higher(resonantEndpoints[0], resonantEndpoints[1], 'C2*cos(x)').x, 0);
expect('a family cannot meet inconsistent endpoint data', higher(resonantEndpoints[0].replace('y(pi)=0','y(pi)=1'), resonantEndpoints[1], resonantEndpoints[3]).x, Math.PI);
expect('particular must also solve the ODE', higher(cases[13][0], cases[13][1], '4*x/pi+x*(x-pi/4)').status, 'mismatch');
expect('typed conditions need a particular', higher(cases[13][0], cases[13][1]).status, 'unverified');
expect('unevaluated integral', higher(cases[0][0], 'integral(x)').status, 'unverified');
expect('implicit formula', verify(DFRead.read(cases[0][0]), sol('x-y', null), three, view).status, 'unverified');
expect('no closed form stays unverified even with a formula supplied', verify(DFRead.read(cases[0][0]), { ...family(cases[0][1]), has_closed_form: false }, three, view).status, 'unverified');
expect('parameters keep their assigned values', higher(cases[5][0] + ', a=2.3', cases[5][1]).status, 'verified');
expect('small coefficients do not conceal the wrong family', higher("1e-15*y''+1e-15*y=0", 'C1+C2*x').status, 'mismatch');
expect('an identically zero leading term cannot verify an arbitrary family', higher("a*y''=0,a=0", 'C1*cos(x)+C2*sin(x)').status, 'unverified');
expect('a failure beyond the first sample is reported', higher("y''=0", 'C1+C2*x+(x-0.5+abs(x-0.5))^3').x > 0.5, true);
// Exercises whose solution cannot be counted by ranks: a nonlinear equation, or a family written with a phase.
// One explicit solution is still checked by substitution and against every condition.
const conditionedBy = (eq, general, y_of_x, how_many, series = null) => verify(DFRead.read(eq), { has_closed_form: true, singular_solutions: [],
  general_solution: { y_of_x_and_C: general, series }, particular_solution: how_many ? { latex: '', y_of_x, how_many } : null }, three, view).status;
const growth = "y*y''=(y')^2,y(0)=1,y'(0)=2";
expect('nonlinear initial data', conditionedBy(growth, 'C1*exp(C2*x)', 'exp(2*x)', 'one'), 'verified');
expect('nonlinear initial data, wrong slope', conditionedBy(growth, 'C1*exp(C2*x)', 'exp(3*x)', 'one'), 'mismatch');
expect('nonlinear initial data, not a solution', conditionedBy(growth, 'C1*exp(C2*x)', '1+2*x', 'one'), 'mismatch');
expect('nonlinear, a claim of many solutions is not certified', conditionedBy(growth, 'C1*exp(C2*x)', 'exp(2*x)', 'infinitely many'), 'unverified');
expect('nonlinear, a claim of no solution is not certified', conditionedBy(growth, 'C1*exp(C2*x)', null, 'none'), 'unverified');
expect('nonlinear, a formula with a free constant is not one solution', conditionedBy(growth, 'C1*exp(C2*x)', 'exp(C2*x)', 'one'), 'unverified');
expect('nonlinear, x is missing', conditionedBy("y''=2*y*y',y(0)=0,y'(0)=1", 'C1*tan(C1*x+C2)', 'tan(x)', 'one'), 'verified');
expect('nonlinear boundary data', conditionedBy("y*y''=(y')^2,y(0)=1,y(1)=2", 'C1*exp(C2*x)', '2^x', 'one'), 'verified');
expect('nonlinear, the highest derivative squared has two branches', conditionedBy("(y'')^2=4,y(0)=0,y'(0)=0", 'C1+C2*x+x^2', 'x^2', 'one'), 'unverified');
expect('a shifted absolute value hides a second acceleration', conditionedBy("abs(y''+2)=2,y(0)=0,y'(0)=0", 'C1+C2*x', '0', 'one'), 'unverified');
expect('an odd power has a unique real acceleration', conditionedBy("(y'')^3=8,y(0)=0,y'(0)=0", 'C1+C2*x+x^2', 'x^2', 'one'), 'verified');
expect('nonlinear, a root of the slope', conditionedBy("y''=sqrt(1+(y')^2),y(0)=1,y'(0)=0", 'cosh(x+C1)+C2', 'cosh(x)', 'one'), 'verified');
expect('a phase in the family, initial data', conditionedBy("y''+y=0,y(0)=1,y'(0)=0", 'C1*cos(x+C2)', 'cos(x)', 'one'), 'verified');
expect('a phase in the family does not hide a whole family', conditionedBy("y''+y=0,y(0)=0,y(pi)=0", 'C1*cos(x+C2)', 'sin(x)', 'one'), 'unverified');
// Half-order Bessel, written the way the model writes it: a power series divided by the root of |x|.
const besselOverRoot = "x^2*y''+x*y'+(x^2-1/4)*y=0", six = { about: 0, through_power: 6 };
const cosine = '1-x^2/2+x^4/24-x^6/720', sine = 'x*(1-x^2/6+x^4/120-x^6/5040)';
expect('the sixth cosine coefficient has the wrong sign only on the left', conditionedBy(besselOverRoot, `C1*(${cosine.replace('x^6/720','x^5*abs(x)/720')})/sqrt(abs(x))+C2*${sine}/sqrt(abs(x))`, null, '', six), 'mismatch');
expect('a series over sqrt(abs(x))', conditionedBy(besselOverRoot, `C1*(${cosine})/sqrt(abs(x))+C2*${sine}/sqrt(abs(x))`, null, '', six), 'verified');
for (const [from, to] of [['1-x^2/2', '1-x^2/3'], ['x^4/24', 'x^4/25'], ['x^6/720', 'x^6/730']])
  expect('the same with ' + to, conditionedBy(besselOverRoot, `C1*(${cosine.replace(from, to)})/sqrt(abs(x))+C2*${sine}/sqrt(abs(x))`, null, '', six), 'mismatch');
expect('an error on the negative side only', conditionedBy(besselOverRoot, `C1*(${cosine}+(abs(x)-x)^3)/sqrt(abs(x))+C2*${sine}/sqrt(abs(x))`, null, '', six), 'unverified');
// Exponents 1/3 and -1/3 (29 December 2026, the real model): the checker had rounded the exponent itself.
const thirds = "x^2 y''+x y'+(2x-1/9)y=0";
const third = 'C1*abs(x)^(1/3)*(1-6*x/5*(1-6*x/16*(1-6*x/33*(1-6*x/56*(1-6*x/85*(1-6*x/120))))))+C2*abs(x)^(-1/3)*(1-6*x*(1-6*x/8*(1-6*x/21*(1-6*x/40*(1-6*x/65*(1-6*x/96))))))';
expect('a Frobenius series with thirds', conditionedBy(thirds, third, null, '', six), 'verified');
for (const [from, to] of [['6*x/16', '6*x/17'], ['6*x/120', '6*x/121'], ['6*x/96', '6*x/95'], ['(1/3)', '(1/3+0.0001)']])
  expect('the same with ' + to, conditionedBy(thirds, third.replace(from, to), null, '', six), 'mismatch');
for (let n = 5; n <= 8; n++) {
  const f = Array.from({ length: n }, (_, i) => 'C' + (i+1) + '*x^' + i).join('+');
  expect('order ' + n + ' Taylor and full rank', higher('y^(' + n + ')=0', f).status, 'verified');
  expect('order ' + n + ' wrong highest derivative', higher('y^(' + n + ')=0', f + '+x^' + n).status, 'mismatch');
}
// Only the calculator fields below are amended by hand. The source fixtures
// retain the worked answers, as delivered, for the fields this checker uses.
const [saved42,saved44]=JSON.parse(readFileSync(new URL('./fixture_nonlinear_cases.json',import.meta.url),'utf8'));
const checkCases=(record,solution,data='',part)=>verify(DFRead.read(record.equation+data),
  {...solution,particular_solution:part?{how_many:'one',latex:'',y_of_x:part}:null},[],view);
const branch=(formula,label)=>({latex:label,y_of_x:formula,explanation:'Another case of the family.'});
const fixed42={...saved42.solution,singular_solutions:saved42.solution.singular_solutions.map(s=>({...s,y_of_x:'C1'}))};
expect('42 original missing constant family',checkCases(saved42,saved42.solution).status,'unverified');
const c42=checkCases(saved42,fixed42);
expect('42 constant family checked with multiple constants',c42.status==='verified' && c42.singular[0].choices>=3,true);
expect('42 the constant IVP selects the constant case',checkCases(saved42,fixed42,",y(0)=5,y'(0)=0",'5').conditionCase,1);
expect('42 an incorrect branch is caught away from its zero constant',checkCases(saved42,{...fixed42,singular_solutions:[branch('C1*x','')]}).status,'mismatch');
expect('42 a restricted real parameter is tested for three usable assignments',checkCases(saved42,{...fixed42,singular_solutions:[branch('sqrt(C1)','')]}).status,'verified');
expect('42 one usable assignment cannot verify a parameterized branch',checkCases(saved42,{...fixed42,singular_solutions:[branch('sqrt(0.005-(C1-0.36)^2)','')]}).status,'unverified');
const tangent='C1*tan(2*C1*x+C2)', rational='C1/(1-2*C1*x)';
// The exponential quotient includes both tanh and coth trajectories and equilibria.
const hyperbolic='C1*(1+C2*exp(4*C1*x))/(1-C2*exp(4*C1*x))';
const fixed44={...saved44.solution,general_solution:{...saved44.solution.general_solution,y_of_x_and_C:tangent},
  singular_solutions:[branch(rational,'K=0'),branch(hyperbolic,'K<0')]};
expect('44 original printed cases have only one calculator formula',checkCases(saved44,saved44.solution).status,'unverified');
expect('44 reparameterized real cases',checkCases(saved44,fixed44).status,'verified');
for(const [label,data,formula,index] of [
  ['tangent',",y(0)=0,y'(0)=2",'tan(2*x)',0],['rational',",y(0)=1,y'(0)=2",'1/(1-2*x)',1],
  ['tanh',",y(0)=0,y'(0)=-2",'-tanh(2*x)',2],
  ['outside the equilibria',",y(0)=2,y'(0)=6",'(3+exp(4*x))/(3-exp(4*x))',2]]) {
  const checked=checkCases(saved44,fixed44,data,formula);
  expect('44 '+label+' satisfies the typed conditions',checked.status,'verified');
  expect('44 '+label+' selects exactly its own case',checked.conditionCase,index);
}
expect('44 wrong hyperbolic sign is refused',checkCases(saved44,{...fixed44,singular_solutions:[fixed44.singular_solutions[0],branch('C1*tanh(2*C1*x+C2)','')]}).status,'mismatch');
expect('44 two matching cases give the same regular initial solution',checkCases(saved44,{...fixed44,singular_solutions:[...fixed44.singular_solutions,branch('0+'+tangent,'')]},",y(0)=0,y'(0)=2",'tan(2*x)').status,'verified');
expect('44 one condition alone cannot select a unique solution',checkCases(saved44,fixed44,',y(0)=0','tan(2*x)').status,'unverified');
const regularExamples=JSON.parse(readFileSync(new URL('./fixture_regular_ivps.json',import.meta.url),'utf8'));
function checkInitial(row,changes={},equation=row.equation) {
  return verify(DFRead.read(equation),{...row.solution,...changes},[],view);
}
for (const [i,row] of regularExamples.entries()) {
  const result=checkInitial(row);
  expect('real regular IVP '+i+' verified',result.status,'verified');
  expect('real regular IVP '+i+' tests the exact particular and all data',result.particularSamples>=12 && result.conditionsChecked===2,true);
  expect('real regular IVP '+i+' scopes the verdict for an unchecked series',!!result.generalUnchecked,i!==1);
}
const [cubic,exponential,squaredIVP]=regularExamples;
expect('all matching exponential cases agree',checkInitial(exponential).conditionReason.includes('matching formulas agree'),true);
for (const [row,bad] of [[cubic,'1/(1-2*x)'],[exponential,'-ln(1-2*x)'],[squaredIVP,'4/(2-2*x)^2']]) {
  expect('wrong particular '+bad,checkInitial(row,{particular_solution:{...row.solution.particular_solution,y_of_x:bad}}).status,'mismatch');
}
const implicit={general_solution:{y_of_x_and_C:null,series:null},singular_solutions:[]};
expect('a quadrature and an exact regular particular',checkInitial(cubic,implicit).status,'verified');
expect('a quadrature flags the general formula',!!checkInitial(cubic,implicit).generalUnchecked,true);
expect('a wrong general formula still fails',checkInitial(cubic,{...implicit,general_solution:{y_of_x_and_C:'C1*x+C2',series:null}}).status,'mismatch');
expect('a wrong series coefficient still fails',checkInitial(cubic,{general_solution:{...cubic.solution.general_solution,
  y_of_x_and_C:cubic.solution.general_solution.y_of_x_and_C.replace('C1^3*x^2','2*C1^3*x^2')}}).status,'mismatch');
expect('unreadable general can be reported',checkInitial(cubic,{general_solution:{y_of_x_and_C:'unknown(x)',series:null}}).status,'verified');
expect('a wrong case after an unreadable case is still wrong',checkInitial(cubic,{...implicit,singular_solutions:[
  {y_of_x:null},{y_of_x:'2/(C1-x)'}]}).status,'mismatch');
expect('an unrestricted constant must actually be a family',checkInitial(squaredIVP,{...implicit,singular_solutions:[
  {y_of_x:'C1',latex:'y=C_1',explanation:'Every constant.'}]}).status,'mismatch');
const restricted={...squaredIVP.solution.singular_solutions[1],latex:'y=1.',explanation:'Substitution gives C_1=1.'};
expect('a bound but wrong equilibrium is rejected',checkInitial(squaredIVP,{...implicit,singular_solutions:[restricted]}).status,'mismatch');
const hiddenCase={...fixed44,singular_solutions:[],particular_solution:{y_of_x:'tan(2*x)',how_many:'one'},
  final_answer:{latex:'\\begin{cases} f & C_1>0\\\\g & C_1=0\\end{cases}'}};
const incomplete=verify(DFRead.read(saved44.equation+",y(0)=0,y'(0)=2"),hiddenCase,[],view);
expect('printed but uncheckable cases scope the regular IVP verdict',incomplete.status==='verified' && !!incomplete.generalUnchecked,true);
for (const equation of ["x*y''=2*x*y^3,y(0)=1,y'(0)=1","y''=2*y^3,y(0)=1,y(-1)=0.5","y''=2*y^3,y(0)=1"]) {
  expect('quadrature keeps its prior gate '+equation,checkInitial(cubic,implicit,equation).status,'unverified');
}
expect('a quadrature without data stays unverified',checkInitial(cubic,{...implicit,particular_solution:null},"y''=2*y^3").status,'unverified');
console.log(failed ? '\nFAILED: ' + failed : '\nALL PASS');
process.exit(failed ? 1 : 0);
