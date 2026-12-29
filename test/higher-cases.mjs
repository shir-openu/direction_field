// Worked by hand. The two expressions in each row are a family and a counterexample.
export const zeroEndpoints = ["y'' = -2, y(0)=0, y(pi)=0",
  'C1+C2*x-x^2', 'C1+C2*x+x^2', 'x*(pi-x)'];
export const resonantEndpoints = ["y'' + y = 0, y(0)=0, y(pi)=0",
  'C1*cos(x)+C2*sin(x)', 'C1*cos(2*x)+C2*sin(2*x)', 'C2*sin(x)'];
export const cases = [
  ["y'' - 5y' + 6y = e^(2x)",
    '(C1-x)*exp(2*x)+C2*exp(3*x)', 'C1*exp(2*x)+C2*exp(3*x)+x*exp(2*x)'],
  ['(D^2 - 4D + 4)y = 8(x^2 + e^(2x) + sin 2x)',
    '(C1+C2*x+4*x^2)*exp(2*x)+2*x^2+4*x+3+cos(2*x)', '(C1+C2*x)*exp(2*x)+2*x^2+cos(2*x)'],
  ['(D^3 - 3D^2 + 4)y = 0',
    '(C1+C2*x)*exp(2*x)+C3*exp(-x)', '(C1+C2*x)*exp(2*x)+C3*exp(x)'],
  ["x^2 y'' - 3x y' + 4y = (1+x)^2",
    'x^2*(C1+C2*ln(abs(x))+ln(abs(x))^2/2)+1/4+2*x', 'x^2*(C1+C2*ln(abs(x)))+1/4+2*x'],
  ['x^2 d^2y/dx^2 + x dy/dx + y = sin(log(x^2))',
    'C1*cos(ln(abs(x)))+C2*sin(ln(abs(x)))-sin(ln(x^2))/3', 'C1*cos(ln(abs(x)))+C2*sin(ln(abs(x)))+sin(ln(x^2))/3'],
  ['d^2y/dx^2 + a^2 y = sec(ax)',
    'C1*cos(a*x)+C2*sin(a*x)+cos(a*x)*ln(abs(cos(a*x)))/a^2+x*sin(a*x)/a', 'C1*cos(a*x)+C2*sin(a*x)+x*sin(a*x)/a'],
  ['d^4y/dx^4 - m^4 y = 0',
    'C1*exp(m*x)+C2*exp(-m*x)+C3*cos(m*x)+C4*sin(m*x)', 'C1*exp(m*x)+C2*exp(-m*x)+C3*cos(m*x)+C4*sin(2*m*x)'],
  ["y'' + y = tan x",
    'C1*cos(x)+C2*sin(x)-cos(x)*ln(abs(sec(x)+tan(x)))', 'C1*cos(x)+C2*sin(x)+cos(x)*ln(abs(sec(x)+tan(x)))'],
  ["y y'' = (y')^2", 'C1*exp(C2*x)', 'C1+C2*exp(x)'],
  ["y''' = x e^x", 'C1+C2*x+C3*x^2+(x-3)*exp(x)', 'C1+C2*x+C3*x^2+x*exp(x)'],
  ["(1-x^2)y'' - 2x y' + 2y = 0",
    'C1*x+C2*(x*ln(abs((1+x)/(1-x)))/2-1)', 'C1*x+C2*(x*ln(abs((1+x)/(1-x)))/2+1)'],
  ['d^2x/dt^2 + 4x = sin t', 'C1*cos(2*x)+C2*sin(2*x)+sin(x)/3', 'C1*cos(2*x)+C2*sin(2*x)-sin(x)/3'],
  ["(D^2 + 1)y = x sin x, y(0)=0, y'(0)=1",
    'C1*cos(x)+C2*sin(x)+(x*sin(x)-x^2*cos(x))/4', 'C1*cos(x)+C2*sin(x)+x*sin(x)/4',
    'sin(x)+(x*sin(x)-x^2*cos(x))/4'],
  ["y'' + 4y = 0, y(0)=0, y(pi/4)=1", 'C1*cos(2*x)+C2*sin(2*x)', 'C1*cos(x)+C2*sin(x)', 'sin(2*x)'],
  ["x y'' + y' = 0", 'C1+C2*ln(abs(x))', 'C1+C2*x'],
  zeroEndpoints, resonantEndpoints,
];

export const family = (formula, particular) => ({
  has_closed_form: true, general_solution: { y_of_x_and_C: formula },
  particular_solution: particular ? { latex: particular, y_of_x: particular } : null,
  singular_solutions: [],
});
