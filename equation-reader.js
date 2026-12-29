/* equation-reader.js - reads an ordinary differential equation the way people type it.

   Why this exists (2026-12-28): two exercises of the course,
       (2x^2y+xy^2)*y' = 2x*y^2 + y^3 + x^4*cosx*e^(-y/x)      and      y'=(1-cos(xy))*exp(sin(xy))
   could not be read by the page: "xy" and "cosx" were unknown names to it.

   It understands:
     products without a sign      2x^2y   xy   x(y+1)   (x+1)(y-2)   xcosy
     functions without brackets   cosx   sin 2x   ln|x|   tan y/x (= (tan y)/x)   sin^2 x
     every way to write y'        y'  dy/dx  y'(x)  dx/dy  (x+y)dx + (x-y)dy = 0  \dot y  dy/dt
     LaTeX                        \frac{y}{x}  \sqrt{1-y^2}  e^{-x}  \cos x  \left( \right)
     signs from other keyboards   minus, dot, times, superscripts, root, pi, curly primes
     initial conditions           y' = x + y, y(0) = 1      (kept apart: they are not the equation)
     from phones and textbooks    y" + y = 0   y_2 + y = 0   y^iv = y   y'' = x with y(0) = 1
     other letters                z' = 2tz   dP/dt = P(1 - P)   x' = x + t    (drawn as y and x)
     constants                    y' = ay - by^2, a = 2      (a letter without a value counts as 1)
     capitals and indices         dT/dt = -k(T - T_0)   dP/dt = kP(1 - P/K)   T0 is T_0
   x^2y is x^2 times y and e^2x is e^2 times x: an exponent without brackets is one thing. The
   page always draws the equation as it was read, so a different meaning is seen at once. What
   can only be guessed is asked: x2 is most often an x^2 that lost its superscript on the way.

   read(text) sets order on every successful reading. At orders 2 through 8 the
   result has residual(x,[y,y',...,y^(n)]) and conditions [{d,x,value},...].
   key() identifies the equation independently of its typed conditions.
   At order 1 the original result is:
                  { ok: true,
                   slope(x, y)            y' at a point (NaN where there is none)
                   residual(x, y, m)      0 when the slope m satisfies the equation
                   several                true when y' does not appear to the first power only: such
                                          an equation can allow several slopes at one point
                   explicit               the equation is y' = f(x, y)
                   tex                    the equation in LaTeX, as it was read
                   plain                  the same in plain signs, every product written with *
                   initial                [[x0, y0], ...] from y(x0) = y0
                   renamed                for instance { t: 'x', z: 'y' }
                   constants              for instance { a: 2, b: 1 }
                   key() }                a short name of the equation itself: two ways of writing one
                                          equation have the same key, two equations never do
                 { ok: false, error,      one sentence that says what could not be read
                   unknown }              true: it may still be an equation that a mathematician can
                                          read (a function this program does not know, say)

   Nothing that was typed is ever run: the text becomes a tree, and only the tree is computed.
   Loaded by index.html as a plain script (window.DFRead), by the API and by the tests
   (globalThis.DFRead). */
(function (root) {
  'use strict';

  /* ---------- names ---------- */
  // The same function under every name it is known by.
  var FUNCS = {
    sin: 'sin', cos: 'cos', tan: 'tan', tg: 'tan', cot: 'cot', ctg: 'cot', cotg: 'cot', cotan: 'cot', sec: 'sec', csc: 'csc', cosec: 'csc',
    arcsin: 'asin', arccos: 'acos', arctan: 'atan', arctg: 'atan', asin: 'asin', acos: 'acos', atan: 'atan', arccot: 'acot', arcctg: 'acot', acot: 'acot',
    sinh: 'sinh', cosh: 'cosh', tanh: 'tanh', sh: 'sinh', ch: 'cosh', th: 'tanh', coth: 'coth', sech: 'sech', csch: 'csch', cosech: 'csch',
    arcsinh: 'asinh', arccosh: 'acosh', arctanh: 'atanh', asinh: 'asinh', acosh: 'acosh', atanh: 'atanh', arsinh: 'asinh', arcosh: 'acosh', artanh: 'atanh',
    exp: 'exp', ln: 'ln', log: 'ln', lg: 'lg', sqrt: 'sqrt', cbrt: 'cbrt', abs: 'abs', sgn: 'sign', sign: 'sign', signum: 'sign'
  };
  var RUN = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    cot: function (v) { return 1 / Math.tan(v); }, sec: function (v) { return 1 / Math.cos(v); }, csc: function (v) { return 1 / Math.sin(v); },
    asin: Math.asin, acos: Math.acos, atan: Math.atan, acot: function (v) { return Math.PI / 2 - Math.atan(v); },
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, coth: function (v) { return 1 / Math.tanh(v); },
    sech: function (v) { return 1 / Math.cosh(v); }, csch: function (v) { return 1 / Math.sinh(v); },
    asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
    exp: Math.exp, ln: Math.log, lg: Math.log10, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, sign: Math.sign
  };
  var TEX = {
    asin: '\\arcsin', acos: '\\arccos', atan: '\\arctan', acot: '\\operatorname{arccot}', asinh: '\\operatorname{arsinh}', acosh: '\\operatorname{arcosh}', atanh: '\\operatorname{artanh}',
    lg: '\\log_{10}', sign: '\\operatorname{sgn}', sech: '\\operatorname{sech}', csch: '\\operatorname{csch}'
  };
  var GREEK = { alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3', delta: '\u03b4', epsilon: '\u03b5', varepsilon: '\u03f5', zeta: '\u03b6', eta: '\u03b7', theta: '\u03b8', kappa: '\u03ba', lambda: '\u03bb', mu: '\u03bc', nu: '\u03bd', xi: '\u03be', rho: '\u03c1', sigma: '\u03c3', tau: '\u03c4', phi: '\u03c6', varphi: '\u03d5', omega: '\u03c9' };
  // Longest first, so that "sinh" is not "sin" and "h".
  var NAMES = Object.keys(FUNCS).concat(Object.keys(GREEK), ['pi']).sort(function (a, b) { return b.length - a.length; });
  // Two and three letters that are a name only when they stand alone: "th x", "mu y", not "mux".
  var SHORT = { sh: 1, ch: 1, th: 1, tg: 1, lg: 1, mu: 1, nu: 1, xi: 1, eta: 1, rho: 1, tau: 1, phi: 1 };

  function fail(message) { var e = new Error(message); e.reader = true; throw e; }
  function strange(message) { var e = new Error(message); e.reader = e.unknown = true; throw e; }

  /* ---------- the text, in one alphabet ---------- */
  var SUPER = { '\u2070': '0', '\u00b9': '1', '\u00b2': '2', '\u00b3': '3', '\u2074': '4', '\u2075': '5', '\u2076': '6', '\u2077': '7', '\u2078': '8', '\u2079': '9', '\u207a': '+', '\u207b': '-', '\u207f': 'n', '\u02e3': 'x', '\u02b8': 'y' };
  function clean(text) {
    var s = String(text == null ? '' : text);
    s = s.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ');
    s = s.replace(/[\u2212\u2010-\u2015]/g, '-');
    s = s.replace(/[\u00b7\u00d7\u2219\u22c5\u2217\u2022]/g, '*').replace(/\u00f7|\u2215|\u2044/g, '/');
    s = s.replace(/[\u2032\u2019\u2018\u00b4\u02b9\u02bc\uff07]/g, "'").replace(/[\u2033\u201d]/g, "''").replace(/`/g, "'");
    s = s.replace(/\u03c0/g, ' pi ').replace(/\u221a/g, ' sqrt ').replace(/\u221b/g, ' cbrt ').replace(/\u212f/g, 'e').replace(/\u00bd/g, '(1/2)').replace(/\u00bc/g, '(1/4)').replace(/\u00be/g, '(3/4)');
    s = s.replace(/[\u2070\u00b9\u00b2\u00b3\u2074-\u207b\u207f\u02e3\u02b8]+/g, function (run) { return '^(' + run.split('').map(function (c) { return SUPER[c]; }).join('') + ')'; });
    s = s.replace(/\*\*/g, '^');
    for (var g in GREEK) s = s.split(GREEK[g]).join(' \\' + g + ' ');
    s = s.replace(/\u00b5/g, ' \\mu ').replace(/[\u2260\u2264\u2265\u2208\u2261\u2248]/g, '>');
    s = s.replace(/(\d)\{,\}(\d)/g, '$1.$2').replace(/(\d),(\d)/g, function (all, a, b, at, whole) {      // 0,5 is a half; (0,1) is a point
      return /\(\s*-?[\d.]*$/.test(whole.slice(0, at)) && /^[\d.]*\s*\)/.test(whole.slice(at + 3)) ? all : a + '.' + b;
    });

    s = s.replace(/^\s*(?:solve|find)\b\s*:?/i, ' ').replace(/^\s*D(?=[A-Za-z]\s*\/\s*d[A-Za-z])/, 'd');      // a phone makes the first letter a capital
    // LaTeX
    s = s.replace(/\\\\(?:\s*\[[^\]]*\])?/g, ' ; ').replace(/\\(?:begin|end)\s*\{[a-z*]+\}/g, ' ').replace(/&/g, ' ');
    s = s.replace(/\\\(|\\\)|\\\[|\\\]|\$/g, ' ');
    s = s.replace(/\\(?:displaystyle|textstyle|scriptstyle|limits|nolimits)\b/g, ' ');
    s = s.replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|big|Big|bigg|Bigg|middle)(?![a-zA-Z])\s*\.?/g, ' ');
    s = s.replace(/\\(?:lvert|rvert|vert|mid)\b/g, '|').replace(/\\\|/g, '|');
    s = s.replace(/\\(?:lbrace|\{)/g, '(').replace(/\\(?:rbrace|\})/g, ')').replace(/\\lbrack\b/g, '[').replace(/\\rbrack\b/g, ']');
    s = s.replace(/\\[dtc]frac/g, '\\frac');
    s = s.replace(/\\(?:cdot|times|ast)(?![a-zA-Z])/g, '*').replace(/\\div(?![a-zA-Z])/g, '/');
    s = s.replace(/\\(?:gt|lt|geq?|leq?|neq?|in|equiv|approx)(?![a-zA-Z])/g, '>');
    s = s.replace(/\\(?:quad|qquad)\b/g, ' ; ').replace(/\\[,;:! ]|~/g, ' ');
    s = s.replace(/\^\s*\{\s*((?:\\prime\s*)+)\}|\^\s*\\prime/g, function (all, many) { return many ? "'".repeat((many.match(/prime/g) || []).length) : "'"; }).replace(/\\prime/g, "'");
    s = s.replace(/\\dot\s*\{\s*([a-zA-Z])\s*\}|\\dot\s*([a-zA-Z])/g, function (all, a, b) { return (a || b) + "'"; });
    s = s.replace(/\\(?:mathrm|mathit|operatorname|mathop|rm|mathbf|boldsymbol)\s*\*?\s*\{([^{}]*)\}/g, ' $1 ').replace(/\\rm\b/g, ' ');
    s = s.replace(/\\(?:text|mbox|textrm)\s*\{([^{}]*)\}/g, ' ; ');
    return s.replace(/[.\s]+$/, '');
  }

  /* ---------- tokens ----------  sp: there is a space before it */
  function tokenize(s, higher) {
    var out = [], i = 0, sp = false, m;
    var loud = !/[a-z]/.test(s.replace(/\\[a-zA-Z]+/g, ''));                 // DY/DX = SIN(X): the caps lock is on
    var mine = {};                                                           // the letters of the derivative: kP is k times P in dP/dt = kP
    s.replace(loud ? /(^|[^A-Za-z\\])[dD]\s?([A-Za-z])(?![A-Za-z])/g : /(^|[^A-Za-z\\])d\s?([A-Za-z])(?![A-Za-z])/g, function (all, a, b) { mine[b] = 1; return all; });
    s.replace(/([A-Za-z])\s*'/g, function (all, a) { mine[a] = 1; return all; });
    function push(k) { k.sp = sp; sp = false; out.push(k); }
    function end() { return out[out.length - 1]; }
    while (i < s.length) {
      var c = s.charAt(i), rest = s.slice(i);
      if (/\s/.test(c)) { sp = true; i++; continue; }
      if (higher && (m = /^@([1-8])/.exec(rest))) {
        push({ t: 'id', n: m[0] }); i += m[0].length; continue;
      }
      m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+(?![\d.]*\s*\^))?/.exec(rest);
      if (m && !sp && i && /[A-Za-z]/.test(s.charAt(i - 1)) && end().t === 'id' && end().n !== 'pi') {      // a figure right behind a letter
        var last = end(), low = last.n.toLowerCase();
        if (/^[xyte]$/.test(low) && !(m[0] === '0' && low !== 'e') || !/^\d{1,3}$/.test(m[0])) fail('Is "' + last.n + m[0] + '" a power? Then write ' + last.n + '^' + m[0] + '. For a product write ' + last.n + '*' + m[0] + '.');
        last.n += '_' + m[0]; i += m[0].length; continue;
      }
      if (m) { push({ t: 'num', v: parseFloat(m[0]), s: m[0] }); i += m[0].length; continue; }
      if (c === '\\') {
        m = /^\\([a-zA-Z]+)/.exec(rest);
        if (!m) strange('I cannot read "' + rest.slice(0, 6) + '".');
        if (m[1] === 'frac') { push({ t: 'frac' }); i += 5; continue; }
        if (m[1].toLowerCase() in FUNCS || m[1] === 'pi') { word(m[1]); i += m[0].length; continue; }
        if (m[1].toLowerCase() in GREEK) { push({ t: 'id', n: m[1].toLowerCase() }); i += m[0].length; continue; }
        strange('I cannot read "' + m[0] + '".');
      }
      m = /^[A-Za-z]+/.exec(rest);
      if (m) { word(m[0]); i += m[0].length; continue; }
      if (c === "'") { push({ t: "'" }); i++; continue; }
      if ('+-*/^()=|,;'.indexOf(c) >= 0) { push({ t: c }); i++; continue; }
      if (c === '{') { push({ t: '(', brace: true }); i++; continue; }
      if (c === '}') { push({ t: ')', brace: true }); i++; continue; }
      if (c === '[') { push({ t: '(', square: true }); i++; continue; }
      if (c === ']') { push({ t: ')', square: true }); i++; continue; }
      if (c === '_') {
        m = /^_\s*(?:\{\s*([A-Za-z0-9]{1,8})\s*\}|(\d+|[A-Za-z]{1,8}))/.exec(rest);
        var before = end(), index = m && (m[1] || m[2]);
        if (index && before && before.t === 'fn' && before.n === 'ln') {
          if (index !== '10') strange('I cannot read a logarithm to the base ' + index + '. Write ln(x)/ln(' + index + ').');
          before.n = 'lg';
        } else if (index && before && before.t === 'id' && before.n !== 'e' && before.n !== 'pi' && before.n.indexOf('_') < 0) before.n += '_' + index;
        else strange('I cannot read an index such as "' + s.slice(Math.max(0, i - 1), i + 2) + '".');
        i += m[0].length; sp = false; continue;
      }
      if (/[<>\u2260\u2264\u2265]/.test(c)) { push({ t: 'rel' }); i++; continue; }
      strange('I cannot read the sign "' + c + '".');
    }
    sizes(out);
    return out;

    // "xcosy" -> x, cos, y.   "ydx" -> y, dx.   A run such as "max" is no product of letters,
    // but "RC" is.
    function word(W) {
      var w = W.toLowerCase(), j = 0, loose = 0, product = !loud && /^[A-Z]{2}$/.test(W);
      while (j < w.length) {
        var name = null;
        for (var n = 0; n < NAMES.length && !name; n++) {
          var cand = NAMES[n];
          if (w.substr(j, cand.length) !== cand) continue;
          if (SHORT[cand] && !(j === 0 && (cand.length === w.length || cand.length === w.length - 1 && /[xyt]$/.test(w)))) continue;
          name = cand;
        }
        if (name) {
          push(name in FUNCS ? { t: 'fn', n: FUNCS[name] } : { t: 'id', n: name });
          j += name.length; loose = 0;
        } else if ((loud ? w : W).charAt(j) === 'd' && j + 1 < w.length) {
          push({ t: 'd', n: W.charAt(j + 1) }); j += 2; loose = 0;
        } else {
          var letter = W.charAt(j++), last = end();
          if (last && last.t === 'id' && last.n === 'd' && w.length === 1) { out[out.length - 1] = { t: 'd', n: letter, sp: last.sp }; sp = false; continue; }   // d y
          loose = /[xyteXYTE]/.test(letter) || mine[letter] || product ? 0 : loose + 1;
          if (loose > 1) strange('I do not know "' + W + '". If it is a product of letters, write * between them.');
          push({ t: 'id', n: letter });
        }
      }
    }
  }

  // X and Y are x and y. Every other letter keeps its size: dT/dt = k(T - t) and kP(1 - P/K)
  // need both. E is the number e only in E^x; anywhere else it is a constant of that name. The
  // constant C is written c, because in a solution C is the constant of integration.
  function sizes(toks) {
    var count = {};
    toks.forEach(function (k, i) {
      if (k.t !== 'id' && k.t !== 'd') return;
      if (k.n === 'X' || k.n === 'Y') k.n = k.n.toLowerCase();
      if (k.n === 'X_0' || k.n === 'Y_0') k.n = k.n.toLowerCase();
      if (k.n === 'E' && toks[i + 1] && toks[i + 1].t === '^') k.n = 'e';
      count[k.n] = (count[k.n] || 0) + 1;
    });
    // "P' = p(1 - p)": the first letter of a line, made a capital by the phone. Not T: T and t
    // are the usual names of a temperature and the time.
    var first = toks[0];
    if (first && first.t === 'id' && /^[A-Z]$/.test(first.n) && first.n !== 'T' && count[first.n] === 1 && count[first.n.toLowerCase()]) { count[first.n] = 0; first.n = first.n.toLowerCase(); }
    if (count.C && count.c) fail('There are a C and a c here. C is kept for the constant of integration: please use another letter for one of them.');
    if (count.C) toks.forEach(function (k) { if (k.n === 'C') k.n = 'c'; });
  }

  /* ---------- the tree ---------- */
  function num(v) { return { t: 'num', v: v, s: String(v) }; }
  function isNum(a, v) { return a.t === 'num' && a.v === v; }
  function add(a, b) { return isNum(a, 0) ? b : isNum(b, 0) ? a : { t: '+', a: a, b: b }; }
  function sub(a, b) { return isNum(b, 0) ? a : isNum(a, 0) ? { t: 'neg', a: b } : { t: '-', a: a, b: b }; }
  function mul(a, b) { return isNum(a, 0) || isNum(b, 0) ? num(0) : isNum(a, 1) ? b : isNum(b, 1) ? a : { t: '*', a: a, b: b }; }
  function div(a, b) { return isNum(a, 0) ? num(0) : isNum(b, 1) ? a : { t: '/', a: a, b: b }; }

  // expr = term {(+|-) term};  term = factors with * / or nothing between them.
  // known: the letters that have a derivative somewhere in the equation, so that N(t) is N.
  function parse(toks, known) {
    var pos = 0, bars = 0;
    known = known || {};
    function peek(k) { return toks[pos + (k || 0)]; }
    function is(t) { var k = toks[pos]; return !!k && k.t === t; }
    function said(k) { return !k ? 'the end' : k.t === 'num' ? k.s : k.n || k.t; }
    function startsAtom(k) { return !!k && (k.t === 'num' || k.t === 'id' || k.t === 'd' || k.t === 'fn' || k.t === '(' || k.t === 'frac' || (k.t === '|' && !bars)); }

    function expr() {
      var left = term();
      while (is('+') || is('-')) { var op = toks[pos++].t; left = { t: op, a: left, b: term() }; }
      return left;
    }
    function term() {
      var left = signed();
      for (;;) {
        if (is('*') || is('/')) { var op = toks[pos++].t; left = { t: op, a: left, b: signed() }; }
        else if (startsAtom(peek())) left = { t: '*', a: left, b: power() };
        else return left;
      }
    }
    function signed() {
      if (is('-')) { pos++; return { t: 'neg', a: signed() }; }
      if (is('+')) { pos++; return signed(); }
      return power();
    }
    function exponent() {                       // e^-x, e^-2, x^2, x^(..), e^sinx: one thing
      if (is('-')) { pos++; return { t: 'neg', a: exponent() }; }
      if (is('+')) { pos++; return exponent(); }
      return power();
    }
    function power() {
      var base = atom();
      if (is('^')) { pos++; return { t: '^', a: base, b: exponent() }; }
      return base;
    }
    function group() {                          // ( ... )
      pos++; var keep = bars; bars = 0;
      var inside = expr();
      if (!is(')')) fail(peek() ? 'A bracket is not closed before "' + said(peek()) + '".' : 'A bracket is not closed.');
      pos++; bars = keep; return inside;
    }
    function primes() { var n = 0; while (is("'")) { n++; pos++; } return n; }
    function ofX() {                            // y(x), y'(x): only the name of the function
      var a = peek(), b = peek(1), c = peek(2);
      if (a && b && c && a.t === '(' && b.t === 'id' && (b.n === 'x' || b.n === 't') && c.t === ')') pos += 3;
    }
    function letters() {                        // is it (x) or (x, y)? Then the letter before it is a function
      var k = pos;
      if (!is('(')) return false;
      do { k++; if (!toks[k] || toks[k].t !== 'id' || !/^[xyt]$/.test(toks[k].n)) return false; k++; } while (toks[k] && toks[k].t === ',');
      return !!toks[k] && toks[k].t === ')';
    }
    function braced() {                         // the two arguments of \frac: {..} or one sign
      if (is('(')) return group();
      var k = peek();
      if (k && k.t === 'num' && k.s.length > 1 && /^\d+$/.test(k.s)) {     // \frac12
        toks.splice(pos, 1, { t: 'num', v: +k.s.charAt(0), s: k.s.charAt(0) }, { t: 'num', v: +k.s.slice(1), s: k.s.slice(1) });
      }
      return atom();
    }
    function atom() {
      var k = peek();
      if (!k) fail('The equation ends too soon.');
      if (k.t === 'num') { pos++; return { t: 'num', v: k.v, s: k.s }; }
      if (k.t === '(') {
        var inside = group();
        if (primes()) strange('I cannot read the derivative of a bracket.');
        return inside;
      }
      if (k.t === '|') {
        pos++; bars++;
        var a = expr();
        if (!is('|')) fail('A sign | is not closed.');
        pos++; bars--; return { t: 'fn', n: 'abs', a: a };
      }
      if (k.t === 'frac') { pos++; var p = braced(), q = braced(); return { t: '/', a: p, b: q, frac: true }; }
      if (k.t === 'd') { pos++; return { t: 'var', n: 'd' + k.n }; }
      if (k.t === 'id') {
        pos++;
        var n = primes();
        if (n > 1) fail('This page is for equations of the first order. There is a second derivative here.');
        if (n || k.n === 'y') ofX();
        if (n) return { t: 'var', n: k.n + "'" };
        if (k.n === 'pi' || k.n === 'e') return { t: 'const', n: k.n };
        if (!/^[xyt]$/.test(k.n) && letters()) { if (known[k.n]) ofX(); else strange('I do not know the function ' + k.n + '.'); }
        return { t: 'var', n: k.n };
      }
      if (k.t === 'fn') { pos++; return applied(k.n); }
      fail('I did not expect "' + said(k) + '" here.');
    }
    function applied(name) {
      var up = null, index = null;
      if (name === 'sqrt' && is('(') && peek().square) {                    // \sqrt[3]{x}
        index = group();
        if (!startsAtom(peek())) return { t: 'fn', n: 'sqrt', a: index };   // sqrt[x]: only another bracket
      }
      if (is('^')) { pos++; up = exponent(); }                              // sin^2 x
      var arg;
      if (is('(')) arg = group();
      else if (is('|')) arg = atom();
      else arg = bare(name);
      if (index) return index.t === 'num' && index.v === 3 ? { t: 'fn', n: 'cbrt', a: arg } : { t: '^', a: arg, b: { t: '/', a: num(1), b: index } };
      if (up && up.t === 'neg' && isNum(up.a, 1) && ('a' + name) in RUN) return { t: 'fn', n: 'a' + name, a: arg };   // sin^-1 x
      var out = { t: 'fn', n: name, a: arg };
      return up ? { t: '^', a: out, b: up } : out;
    }
    // The argument of a function without brackets: cosx, sin 2x, ln xy, tan \frac{y}{x}. It ends
    // at a sign, at a bracket, at another function, and at a space once it holds a letter.
    function bare(name) {
      if (is('-')) { pos++; return { t: 'neg', a: bare(name) }; }
      var k = peek();
      if (!k) fail('The function ' + name + ' has nothing in it.');
      if (k.t === 'fn') return power();                                     // ln cos x
      if (k.t !== 'num' && k.t !== 'id' && k.t !== 'frac') fail('The function ' + name + ' has nothing in it.');
      var out = power(), letter = !/^num$/.test(k.t);
      for (;;) {
        k = peek();
        if (!k || (k.t !== 'num' && k.t !== 'id' && k.t !== 'frac') || (letter && k.sp)) return out;
        letter = letter || k.t !== 'num';
        out = { t: '*', a: out, b: power() };
      }
    }

    var tree = expr();
    if (pos !== toks.length) fail(peek().t === ')' ? 'There is a closing bracket too many.' : 'I did not expect "' + said(peek()) + '" here.');
    return tree;
  }

  function each(a, f) { if (a.a) each(a.a, f); if (a.b) each(a.b, f); f(a); }
  function has(a, names) { var yes = false; each(a, function (k) { if (k.t === 'var' && names.indexOf(k.n) >= 0) yes = true; }); return yes; }

  /* ---------- computing ---------- */
  // x^(p/q) with an odd q is a real root also for a negative x: y^(2/3), (x-1)^(1/3).
  function ratio(b) {
    var minus = false;
    while (b.t === 'neg') { minus = !minus; b = b.a; }
    if (b.t !== '/' || b.a.t !== 'num' && !(b.a.t === 'neg' && b.a.a.t === 'num') || b.b.t !== 'num') return null;
    var p = b.a.t === 'neg' ? -b.a.a.v : b.a.v, q = b.b.v;
    if (minus) p = -p;
    if (p % 1 || q % 1 || q < 2 || q % 2 === 0) return null;
    return [p, q];
  }
  function oddRoot(v, p, q) { var r = Math.pow(Math.abs(v), p / q); return v < 0 && p % 2 ? -r : r; }

  // The tree as a function of (x, y, m): closures, on every device and on the server.
  function closure(a) {
    var f, g, c, r;
    switch (a.t) {
      case 'num': c = a.v; return function () { return c; };
      case 'const': c = a.n === 'pi' ? Math.PI : Math.E; return function () { return c; };
      case 'par': c = a.v; return function () { return c; };
      case 'var':
        if (a.n === 'x') return function (x) { return x; };
        if (a.n === 'y') return function (x, y) { return y; };
        if (a.n === 'm' || a.n === 'dy') return function (x, y, m) { return m; };
        if (a.n === 'dx') return function () { return 1; };
        return fail('I cannot compute "' + a.n + '".');
      case 'neg': f = closure(a.a); return function (x, y, m) { return -f(x, y, m); };
      case 'fn': f = closure(a.a); g = RUN[a.n]; return function (x, y, m) { return g(f(x, y, m)); };
    }
    f = closure(a.a); g = closure(a.b);
    switch (a.t) {
      case '+': return function (x, y, m) { return f(x, y, m) + g(x, y, m); };
      case '-': return function (x, y, m) { return f(x, y, m) - g(x, y, m); };
      case '*': return function (x, y, m) { return f(x, y, m) * g(x, y, m); };
      case '/': return function (x, y, m) { return f(x, y, m) / g(x, y, m); };
      case '^':
        r = ratio(a.b);
        if (r) return function (x, y, m) { return oddRoot(f(x, y, m), r[0], r[1]); };
        return function (x, y, m) { return Math.pow(f(x, y, m), g(x, y, m)); };
    }
    fail('I cannot compute this.');
  }
  // The same as program text, built from the tree alone: several times faster, for drawing.
  function program(a) {
    var r;
    switch (a.t) {
      case 'num': return '(' + String(a.v) + ')';
      case 'const': return a.n === 'pi' ? 'Math.PI' : 'Math.E';
      case 'par': return '(' + String(a.v) + ')';
      case 'var':
        if (a.n === 'x' || a.n === 'y') return a.n;
        if (a.n === 'm' || a.n === 'dy') return 'm';
        if (a.n === 'dx') return '1';
        return fail('I cannot compute "' + a.n + '".');
      case 'neg': return '(-' + program(a.a) + ')';
      case 'fn': return 'R.' + a.n + '(' + program(a.a) + ')';
      case '^':
        r = ratio(a.b);
        if (r) return 'O(' + program(a.a) + ',' + r[0] + ',' + r[1] + ')';
        return 'Math.pow(' + program(a.a) + ',' + program(a.b) + ')';
    }
    return '(' + program(a.a) + a.t + program(a.b) + ')';
  }
  function compute(a) {
    var slow = closure(a);
    try {
      if (typeof window === 'undefined') return slow;                       // the server never builds programs
      return new Function('R', 'O', '"use strict";return function(x,y,m){return ' + program(a) + ';};')(RUN, oddRoot);
    } catch (e) { return slow; }
  }

  // a as A + B*u for the unknown u (y', or dx/dy), or null when it is not of that form.
  function linear(a, unknown) {
    if (!has(a, unknown)) return [a, num(0)];
    var p, q;
    switch (a.t) {
      case 'var': return [num(0), num(1)];
      case 'neg': p = linear(a.a, unknown); return p && [neg(p[0]), neg(p[1])];
      case '+': p = linear(a.a, unknown); q = linear(a.b, unknown); return p && q && [add(p[0], q[0]), add(p[1], q[1])];
      case '-': p = linear(a.a, unknown); q = linear(a.b, unknown); return p && q && [sub(p[0], q[0]), sub(p[1], q[1])];
      case '*':
        if (has(a.a, unknown) && has(a.b, unknown)) return null;
        p = linear(a.a, unknown); q = linear(a.b, unknown);
        if (!p || !q) return null;
        return has(a.a, unknown) ? [mul(p[0], a.b), mul(p[1], a.b)] : [mul(a.a, q[0]), mul(a.a, q[1])];
      case '/':
        if (has(a.b, unknown)) return null;
        p = linear(a.a, unknown); return p && [div(p[0], a.b), div(p[1], a.b)];
    }
    return null;
  }
  function neg(a) { return isNum(a, 0) ? a : { t: 'neg', a: a }; }

  // A first-order field can have more than one direction. Read the actual
  // coefficients of polynomials in the slope, up to degree three.
  function fieldPolynomial(a) {
    if (!has(a,['m','dy'])) return [a];
    if (a.t==='var') return [num(0),num(1)];
    const u=a.a && fieldPolynomial(a.a);
    if (!u) return null;
    if (a.t==='neg') return u.map(neg);
    const v=a.b && fieldPolynomial(a.b);
    if (!v) return null;
    function product(p,q) {
      if (p.length+q.length-1>4) return null;
      const out=Array.from({length:p.length+q.length-1},()=>num(0));
      p.forEach((term,i)=>q.forEach((factor,j)=>{out[i+j]=add(out[i+j],mul(term,factor));}));
      return out;
    }
    if (a.t==='*') return product(u,v);
    if (a.t==='/' && v.length===1) return u.map(t=>div(t,v[0]));
    if (a.t==='+' || a.t==='-') {
      const combine=a.t==='+' ? add : sub;
      return Array.from({length:Math.max(u.length,v.length)},(_,i)=>combine(u[i]||num(0),v[i]||num(0)));
    }
    if (a.t==='^' && u.length<=2 && (isNum(a.b,2) || isNum(a.b,3))) {
      const square=product(u,u);
      return isNum(a.b,2) ? square : product(square,u);
    }
    return null;
  }

  function fieldRoots(coeff) {
    if (coeff.some(v=>!finite(v))) return [];
    const [d,c,b,a]=coeff;
    if (!a) {
      if (!b) return c ? [-d/c] : [];
      const delta=c*c-4*b*d, tol=32*Number.EPSILON*(c*c+Math.abs(4*b*d));
      if (delta < -tol) return [];
      if (Math.abs(delta)<=tol) return [-c/(2*b)];
      const q=-(c+(c<0?-1:1)*Math.sqrt(delta))/2;
      return [q/b,d/q];
    }
    const shift=b/(3*a), p=c/a-3*shift*shift, q=d/a+shift*(2*shift*shift-c/a);
    const half=q/2, third=p/3, cube=third**3, delta=half*half+cube;
    const tol=64*Number.EPSILON*(half*half+Math.abs(cube));
    if (delta>tol) {
      const u=Math.cbrt(-half-(half<0?-1:1)*Math.sqrt(delta));
      return [u-(u?third/u:0)-shift];
    }
    if (Math.abs(delta)<=tol) {
      const u=Math.cbrt(-half);
      return u ? [2*u-shift,-u-shift] : [-shift];
    }
    const angle=Math.acos(Math.max(-1,Math.min(1,-half/Math.sqrt(-cube))))/3;
    return [0,1,2].map(k=>2*Math.sqrt(-third)*Math.cos(angle+2*Math.PI*k/3)-shift);
  }

  function finite(v) { return typeof v === 'number' && isFinite(v); }

  // y' from F(x, y, y') = 0 when F is not linear in y': Newton, from the tangent at y' = 0 and,
  // where that finds nothing, from a few other slopes ((y')^2 = 4y has no tangent at 0).
  var STARTS = [1, 0.1, 10, -1, -10];
  function newton(F) {
    var EPS = 1e-6;
    function from(x, y, m) {
      for (var it = 0; it < 40; it++) {
        var f = F(x, y, m);
        if (!finite(f)) return NaN;
        if (Math.abs(f) < 1e-10) return m;
        var df = (F(x, y, m + EPS) - F(x, y, m - EPS)) / (2 * EPS);
        if (!finite(df) || Math.abs(df) < 1e-12) return NaN;
        m -= f / df;
        if (!finite(m)) return NaN;
      }
      return Math.abs(F(x, y, m)) < 1e-6 ? m : NaN;
    }
    return function (x, y) {
      var F0 = F(x, y, 0), d0 = (F(x, y, EPS) - F(x, y, -EPS)) / (2 * EPS), m = NaN;
      if (F0 === 0 && !finite(d0)) return 0;      // sqrt(y') = 0: right, and it has no meaning for a slope below 0
      if (finite(F0) && finite(d0) && Math.abs(d0) > 1e-12) m = from(x, y, -F0 / d0);
      for (var k = 0; !finite(m) && k < STARTS.length; k++) m = from(x, y, STARTS[k]);
      return m;
    };
  }

  /* ---------- writing it back ---------- */
  // How strongly a piece holds together: 1 sum, 2 product, 3 power, 4 one thing.
  function strength(a) {
    if (a.t === '+' || a.t === '-' || a.t === 'neg') return 1;
    if (a.t === '*') return 2;
    if (a.t === '/') return 2;
    if (a.t === '^') return 3;
    return 4;
  }
  function spelled(n) { return n === 'm' ? "y'" : n; }
  function derivativeName(d, latex) {
    return d < 4 ? 'y' + "'".repeat(d) : latex ? 'y^{(' + d + ')}' : 'y^(' + d + ')';
  }
  function opensWithMinus(a) { while (a.t === '*' || a.t === '/' && !a.frac) a = a.a; return a.t === 'neg'; }

  function plain(a) {
    function in_(b, min) { var s = plain(b); return strength(b) < min ? '(' + s + ')' : s; }
    function left(b) { return b.t === 'neg' ? plain(b) : in_(b, 2); }           // -a*b is (-a)*b
    function right(b, min) { return opensWithMinus(b) ? '(' + plain(b) + ')' : in_(b, min); }
    switch (a.t) {
      case 'der': return derivativeName(a.d, false);
      case 'num': return a.s || String(a.v);
      case 'const': case 'par': return a.n;
      case 'var': return spelled(a.n);
      case 'neg': return '-' + right(a.a, 2);
      case 'fn': return a.n + '(' + plain(a.a) + ')';
      case '+': return plain(a.a) + ' + ' + right(a.b, 1);
      case '-': return plain(a.a) + ' - ' + right(a.b, 2);
      case '*': return left(a.a) + '*' + (a.b.t === '/' ? '(' + plain(a.b) + ')' : right(a.b, 2));
      case '/': return left(a.a) + '/' + in_(a.b, 3);
      case '^': return (a.a.t === 'der' ? '(' + plain(a.a) + ')' : a.a.t === 'var' && a.a.n === 'm' ? "(y')" : in_(a.a, 4)) + '^' + in_(a.b, 4);
    }
    return '';
  }

  // flat: inside an exponent a/b stays on the line. more: another factor follows on the line, so
  // a function shows its brackets: tan(x) y, never tan x y.
  function tex(a, flat, more) {
    function br(s) { return '\\left(' + s + '\\right)'; }
    function in_(b, min, m) { return strength(b) < min && !(b.t === '/' && !flat) ? br(tex(b, flat)) : tex(b, flat, m); }
    function left(b, m) { return b.t === 'neg' ? tex(b, flat, m) : in_(b, 2, m); }
    function right(b, min, m) { return opensWithMinus(b) ? br(tex(b, flat)) : in_(b, min, m); }
    function of(name, b) { return b.t === 'fn' && b.n === 'abs' ? name + tex(b, flat) : !more && simple(b) ? name + ' ' + tex(b, flat) : name + br(tex(b, flat)); }
    switch (a.t) {
      case 'der': return derivativeName(a.d, true);
      case 'num': return a.s || String(a.v);
      case 'const': case 'par':
        var name = a.n.split('_'), index = name[1] || '';
        return (name[0].length > 1 ? '\\' : '') + name[0] + (index ? '_{' + (/^[A-Za-z]{2,}$/.test(index) ? '\\mathrm{' + index + '}' : index) + '}' : '');
      case 'var': return spelled(a.n);
      case 'neg': return '-' + right(a.a, 2, more);
      case 'fn':
        if (a.n === 'abs') return '\\left|' + tex(a.a, flat) + '\\right|';
        if (a.n === 'sqrt') return '\\sqrt{' + tex(a.a, flat) + '}';
        if (a.n === 'cbrt') return '\\sqrt[3]{' + tex(a.a, flat) + '}';
        return of(TEX[a.n] || '\\' + a.n, a.a);
      case '+': return tex(a.a, flat) + '+' + right(a.b, 1);
      case '-': return tex(a.a, flat) + '-' + right(a.b, 2);
      case '*':
        var last = lastOf(a.a), first = firstOf(a.b), named = first.t === 'fn' && !DRAWN[first.n] || first.t === 'var' && first.n.length > 1;
        var l = left(a.a, !named), r = right(a.b, 2, more);
        if (first.t === 'num') return l + '\\cdot ' + r;
        if (last.t === 'par' && !/^[a-z]{2}/.test(last.n) && a.b.t !== '/' && strength(a.b) < 2) return l + '\\cdot ' + r;      // a (x + 1) is no function of x + 1
        return l + (named || last.t === 'fn' && !DRAWN[last.n] ? '\\,' : ' ') + r;
      case '/': return flat ? left(a.a, true) + '/' + in_(a.b, 3, more) : '\\frac{' + tex(a.a) + '}{' + tex(a.b) + '}';
      case '^':
        if (a.a.t === 'der') return br(tex(a.a, flat)) + '^{' + tex(a.b, true) + '}';
        if (a.a.t === 'fn' && !DRAWN[a.a.n] && a.a.n !== 'exp' && a.b.t === 'num') return of((TEX[a.a.n] || '\\' + a.a.n) + '^{' + tex(a.b, true) + '}', a.a.a);   // cos^2 x
        if (a.a.t === 'var' && a.a.n === 'm') return "\\left(y'\\right)^{" + tex(a.b, true) + '}';
        return (strength(a.a) < 4 || a.a.t === 'fn' && !DRAWN[a.a.n] ? br(tex(a.a, flat)) : tex(a.a, flat)) + '^{' + tex(a.b, true) + '}';
    }
    return '';
  }
  var DRAWN = { abs: 1, sqrt: 1, cbrt: 1 };     // functions whose sign shows where they end
  function simple(a) {                          // cos x, sin 2x: no brackets needed. cos(xy) needs them.
    if (a.t === 'num' || a.t === 'const' || a.t === 'var' || a.t === 'par') return true;
    return a.t === '*' && a.a.t === 'num' && (a.b.t === 'var' || a.b.t === 'const' || a.b.t === 'par');
  }
  function lastOf(a) { while (a.t === '*') a = a.b; return a.t === '^' && a.a.t === 'fn' && a.b.t === 'num' ? a.a : a; }
  function firstOf(a) { for (;;) { if (a.t === '*') a = a.a; else if (a.t === '^') a = a.a; else return a; } }

  /* ---------- the whole ---------- */
  function split(toks, sign) {                  // at signs outside every bracket
    var parts = [[]], depth = 0;
    toks.forEach(function (k) {
      if (k.t === '(') depth++; else if (k.t === ')') depth--;
      if (!depth && sign.indexOf(k.t) >= 0) parts.push([]); else parts[parts.length - 1].push(k);
    });
    return parts;
  }

  function number(toks) {                       // the value of 3pi/2, or NaN
    try { var a = parse(toks.map(copy)); var free = false; each(a, function (k) { if (k.t === 'var') free = true; }); return free ? NaN : closure(a)(); }
    catch (e) { return NaN; }
  }
  // y(0) = 1, y(pi/2) = e  ->  [x0, y0], or null
  function condition(toks) {
    if (toks.length < 6 || toks[0].t !== 'id' || toks[0].n === 'e' || toks[0].n === 'pi' || toks[1].t !== '(') return null;
    var sides = split(toks, '=');
    if (sides.length !== 2 || sides[0][sides[0].length - 1].t !== ')') return null;
    var p = [number(sides[0].slice(2, -1)), number(sides[1])];
    return finite(p[0]) && finite(p[1]) ? p : null;
  }
  // a = 2, k = 1/2  ->  [letter, value], or null
  function value(toks) {
    if (toks.length < 3 || toks[0].t !== 'id' || /^(x|y|t|e|pi)$/.test(toks[0].n) || toks[1].t !== '=') return null;
    var v = number(toks.slice(2));
    return finite(v) ? [toks[0].n, v] : null;
  }
  function copy(k) { var o = {}; for (var n in k) o[n] = k[n]; return o; }

  // The unknown function and its variable, whatever they are called. They become y and x, so that
  // z' = 2tz and dP/dt = P(1 - P) are drawn like any other equation. Other letters are constants.
  function roles(sides, values) {
    var plainLetters = {}, primed = {}, diffs = {}, ratios = [], renamed = {}, constants = {};
    sides.forEach(function (side) {
      each(side, function (k) {
        if (k.t === '/' && k.a.t === 'var' && k.b.t === 'var' && /^d./.test(k.a.n) && /^d./.test(k.b.n)) ratios.push([k.a.n.slice(1), k.b.n.slice(1)]);
        if (k.t !== 'var') return;
        if (/'$/.test(k.n)) primed[k.n.slice(0, -1)] = 1;
        else if (k.n.length === 2 && k.n.charAt(0) === 'd') diffs[k.n.charAt(1)] = 1;
        else plainLetters[k.n] = 1;
      });
    });
    var P = Object.keys(primed), D = Object.keys(diffs), y = 'y', x = 'x';
    if (P.length > 1) fail('There are two derivatives here: ' + P.map(function (n) { return n + "'"; }).join(' and ') + '.');
    if (P.length) {
      y = P[0];
      x = y === 't' ? 'x' : plainLetters.t || diffs.t ? 't' : y !== 'x' ? 'x' : plainLetters.y ? 'y' : 't';
      if (D.length) fail('Write the derivative in one way only: ' + y + "' or d" + y + '/d' + x + '.');
    } else if (D.length) {
      if (D.length === 1) fail('There is d' + D[0] + ' here, but no other differential.');
      if (D.length > 2) fail('There are three differentials here. This page reads an equation of two letters.');
      if (diffs.x && diffs.y) { y = 'y'; x = 'x'; }
      else if (ratios.length) { y = ratios[0][0]; x = ratios[0][1]; }
      else { x = diffs.t ? 't' : diffs.x ? 'x' : D[0]; y = D[0] === x ? D[1] : D[0]; }
    } else if (plainLetters.t && !plainLetters.x) x = 't';
    ['x', 'y', 't'].forEach(function (n) {
      if (plainLetters[n] && n !== x && n !== y) fail('There are three letters here: ' + x + ', ' + y + ' and ' + n + '. This page reads an equation of two.');
    });
    var turnedOver = y === 'x' && x === 'y';     // x' = f(x, y): x as a function of y, in the same plane
    if (!turnedOver) { if (y !== 'y') renamed[y] = 'y'; if (x !== 'x') renamed[x] = 'x'; }
    sides.forEach(function (side) {
      each(side, function (k) {
        if (k.t !== 'var') return;
        if (/'$/.test(k.n)) {
          if (turnedOver) { k.t = '/'; k.a = { t: 'var', n: 'dx' }; k.b = { t: 'var', n: 'dy' }; k.frac = true; delete k.n; } else k.n = 'm';
        } else if (k.n.length === 2 && k.n.charAt(0) === 'd') { if (!turnedOver) k.n = k.n.charAt(1) === y ? 'dy' : 'dx'; }
        else if (turnedOver && (k.n === 'x' || k.n === 'y')) return;
        else if (k.n === y) k.n = 'y';
        else if (k.n === x) k.n = 'x';
        else {
          k.t = 'par'; k.v = Object.prototype.hasOwnProperty.call(values, k.n) ? values[k.n] : 1;
          constants[k.n] = k.v;
        }
      });
    });
    return { renamed: renamed, constants: constants };
  }

  function build(text) {
    var s = clean(text);
    if (!s.trim()) fail('Type an equation first.');
    if (s.length > 500) fail('This equation is too long.');
    var tokens = tokenize(s);
    if (s.includes('=') && !tokens.some(k => k.t === "'" || k.t === 'd' || k.n === 'D')) {
      tokens = tokens.flatMap(k => k.t === 'id' && k.n === 'p' ? [{ ...k, n: 'y' }, { t: "'" }] : [k]);
    }
    var parts = split(tokens, ',;').filter(function (p) { return p.length; });
    // A condition can also stand right after the equation, with nothing but a space between.
    var initial = [], values = {}, eq = null;
    parts.forEach(function (p) {
      var c = condition(p), v = c ? null : value(p);
      if (c) { initial.push(c); return; }
      if (v) { values[v[0]] = v[1]; return; }
      if (p.some(function (k) { return k.t === 'rel'; })) return;            // x > 0, y != 0
      if (eq) fail('There are two equations here. This page reads one.');
      eq = p;
    });
    if (!eq) fail('There is no equation here.');

    var sides = split(eq, '=');
    if (sides.length > 2) {
      // y' = x + y  y(0) = 1
      for (var i = eq.length - 1; i > 0; i--) {
        if (eq[i].t === 'id' && eq[i + 1] && eq[i + 1].t === '(') {
          var late = condition(eq.slice(i));
          if (late) { initial.push(late); eq = eq.slice(0, i); sides = split(eq, '='); break; }
        }
      }
    }
    if (sides.length > 2) fail('There is more than one = here.');
    if (sides.some(function (p) { return !p.length; })) fail('One side of the equation is empty.');
    var known = {};
    eq.forEach(function (k, i) { if (k.t === 'd' || k.t === 'id' && eq[i + 1] && eq[i + 1].t === "'") known[k.n] = 1; });
    var L = parse(sides[0], known), R = sides[1] ? parse(sides[1], known) : null;
    var names = roles(R ? [L, R] : [L], values);
    var whole = R ? { t: '-', a: L, b: R } : L;

    var F, explicit = false, straight = true;    // straight: y' appears to the first power only
    if (!has(whole, ['m', 'dy', 'dx'])) {
      if (R) fail("There is no y' in this equation.");
      R = L; L = { t: 'var', n: 'm' };           // only f(x, y) was typed
      F = sub(L, R); explicit = true;
    } else {
      if (!R) R = num(0);
      F = { t: '-', a: L, b: R };
      explicit = isSlope(L) && !has(R, ['m', 'dy', 'dx']);
    }
    // y' as a function of x and y, with the constants as they stand now.
    var verticalAt = function () { return false; };
    function slopeFunction() {
      if (explicit) return compute(R);
      var G = turned(F), parts = G ? linear(G, ['n']) : linear(F, ['m', 'dy']);      // G: the unknown is dx/dy
      if (!parts) { straight = false; return newton(compute(F)); }
      var A = compute(parts[0]), B = compute(parts[1]);
      // An inverse equation with dx/dy=0 has a vertical tangent. For an
      // undivided differential form require exactly M dx + N dy, with
      // finite M != 0 and N == 0. A hole in an ordinary RHS stays a hole.
      if (G) {
        verticalAt = function (x,y) { var b=B(x,y); return A(x,y)===0 && finite(b) && b!==0; };
      } else if (!has(F,['m']) && has(F,['dx']) && !has(parts[1],['dx'])) {
        var dxPart=linear(parts[0],['dx']);
        if (dxPart && isNum(dxPart[0],0)) {
          verticalAt = function (x,y) { var a=A(x,y); return B(x,y)===0 && finite(a) && a!==0; };
        }
      }
      return G ? function (x, y) { return -B(x, y) / A(x, y); } : function (x, y) { return -A(x, y) / B(x, y); };
    }
    var slopeOf = slopeFunction(), residual = compute(F);
    const polynomial = !straight && fieldPolynomial(F);
    const coefficients = polynomial && polynomial.map(compute);
    return {
      ok: true,
      order: 1,
      conditions: initial.map(p => ({ d: 0, x: p[0], value: p[1] })),
      explicit: explicit,
      several: !straight,
      verticalAt: verticalAt,
      fieldSlopes: coefficients ? (x,y)=>fieldRoots(coefficients.map(f=>f(x,y))).filter(finite) : null,
      slope: function (x, y) { var v = slopeOf(x, y); return finite(v) ? v : NaN; },
      residual: function (x, y, m) { var v = residual(x, y, m); return finite(v) ? v : NaN; },
      tex: tex(L) + '=' + tex(R),
      plain: plain(L) + ' = ' + plain(R),
      initial: initial,
      renamed: names.renamed,
      constants: names.constants,
      key: function () {
        var letters = Object.keys(names.constants).sort(), kept = names.constants;
        function give(values) { each(F, function (k) { if (k.t === 'par') k.v = values[k.n]; }); }
        var test = {};
        letters.forEach(function (n, i) { test[n] = 1.3 + 0.41 * i; });
        give(test);
        if (!straight) {                       // (y')^2 = 4y is more than y' = 2 sqrt(y): it has a key of its own
          var G = compute(F), any = false;
          var rows = PLACES.map(function (p) { var c = powers(function (m) { return G(p[0], p[1], m); }); if (c) any = true; return c ? c.join(' ') : '-'; });
          give(kept);
          return any ? 'p' + hash(letters.join() + '|' + rows.join()) : 'n' + hash(plain(L) + '=' + plain(R));
        }
        var f = slopeFunction(), some = false;
        var values = PLACES.map(function (p) {
          var v = f(p[0], p[1]);
          if (!finite(v)) return '-';
          some = true;
          return Math.abs(v) < 1e-9 ? '0' : String(Number(v.toPrecision(7)));
        });
        give(kept);
        return some ? 'e' + hash(letters.join() + '|' + values.join()) : null;
      }
    };
  }
  // Fixed places at which equations are compared. No exercise has anything special there.
  var PLACES = [[0.6180339887, 0.4142135624], [1.3247179572, 0.2718281828], [2.2360679775, 1.7320508076], [0.3678794412, 2.6457513111], [-0.5772156649, 0.8346268417],
    [-1.6449340668, -0.7642236535], [0.9159655942, -1.2020569032], [3.1462643699, -2.5029078751], [-2.685452001, 3.3598856662], [0.2614972128, 0.1149420449]];
  function hash(text) {
    function h53(seed) {
      var a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
      for (var i = 0; i < text.length; i++) { var c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
      a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
      b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
      return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
    }
    return h53(1) + h53(2);
  }
  // A polynomial in y' (its degree 6 at the most), given by its values: the coefficients, the
  // highest one made 1 - so a whole equation multiplied by something, or with everything moved
  // to one side, gives the same numbers. null when it is not a polynomial.
  function powers(f) {
    var at = [0, 1, -1, 2, -2, 3, -3, 4, -4], d = at.map(f), n = at.length, big = 0, i, k;
    for (i = 0; i < n; i++) { if (!finite(d[i])) return null; big = Math.max(big, Math.abs(d[i])); }
    if (!big) return null;
    for (k = 1; k < n; k++) for (i = n - 1; i >= k; i--) d[i] = (d[i] - d[i - 1]) / (at[i] - at[i - k]);
    var top = n - 1;
    while (top > 0 && Math.abs(d[top]) < 1e-9 * big) top--;
    if (top > 6 || top < 1) return null;
    var c = [d[top]];                          // Newton's form -> powers of y', lowest first
    for (k = top - 1; k >= 0; k--) {
      c = [0].concat(c);
      for (i = 0; i < c.length - 1; i++) c[i] -= at[k] * c[i + 1];
      c[0] += d[k];
    }
    return c.map(function (v) { v /= c[top]; return Math.abs(v) < 1e-8 ? '0' : String(Number(v.toPrecision(6))); });
  }
  function isSlope(a) { return a.t === 'var' && a.n === 'm' || a.t === '/' && a.a.t === 'var' && a.a.n === 'dy' && a.b.t === 'var' && a.b.n === 'dx'; }
  // When every differential stands in dx/dy, the tree with one unknown n in their place.
  function turned(a) {
    var found = 0;
    function walk(k) {
      if (k.t === '/' && k.a.t === 'var' && k.a.n === 'dx' && k.b.t === 'var' && k.b.n === 'dy') { found++; return { t: 'var', n: 'n' }; }
      var o = copy(k);
      if (k.a) o.a = walk(k.a);
      if (k.b) o.b = walk(k.b);
      return o;
    }
    var out = walk(a);
    return found && !has(out, ['dx', 'dy', 'm']) ? out : null;
  }

  // A differential operator is a polynomial in D until it is applied to y.
  // Its coefficients are expressions, kept on the left of each derivative.
  function expandOperators(tree) {
    const zero = () => num(0);
    function combine(p, q, minus) {
      return Array.from({ length: Math.max(p.length, q.length) }, (_, i) =>
        (minus ? sub : add)(p[i] || zero(), q[i] || zero()));
    }
    function product(p, q) {
      if (p.length + q.length - 2 > 8) fail('This page reads derivatives up to order 8.');
      if (p.length > 1 && q.some(k => has(k, ['x']))) {
        fail('Please expand this composition with the product rule because a coefficient depends on x.');
      }
      const out = Array.from({ length: p.length + q.length - 1 }, zero);
      p.forEach((a, i) => q.forEach((b, j) => { out[i + j] = add(out[i + j], mul(a, b)); }));
      return out;
    }
    function invalid() { fail('Write each differential operator acting on the dependent variable.'); }
    function coefficient(k) {
      if (!k.a) return k;
      const a = coefficient(k.a), b = k.b && coefficient(k.b);
      if (a.t === 'num' && (!b || b.t === 'num')) {
        const v = scalar({ ...k, a, b }, 0, [], {});
        if (finite(v)) return num(v);
      }
      return { ...k, a, ...(b && { b }) };
    }
    function visit(k) {
      if (k.t === 'var' && k.n === 'D') return { poly: [zero(), num(1)] };
      if (!k.a) return { expr: k };
      const left = visit(k.a), right = k.b && visit(k.b);
      if (!left.poly && !(right && right.poly)) return { expr: { ...k, a: left.expr, ...(right && { b: right.expr }) } };
      if (k.t === 'neg') return { poly: left.poly.map(a => sub(zero(), a)) };
      if (!right) return invalid();
      if (k.t === '*' && left.poly && right.expr && right.expr.t === 'var' && right.expr.n === 'y') {
        return { expr: left.poly.reduceRight((sum, item, i) => {
          const coeff = coefficient(item), variable = i ? { t: 'der', d: i } : right.expr;
          return coeff.t === 'num' && coeff.v < 0 ? sub(sum, mul(num(-coeff.v), variable)) : add(sum, mul(coeff, variable));
        }, zero()) };
      }
      if ([left.expr, right.expr].some(a => a && has(a, ['y']))) return invalid();
      const p = left.poly || [left.expr], q = right.poly || [right.expr];
      if (k.t === '+' || k.t === '-') return { poly: combine(p, q, k.t === '-') };
      if (k.t === '*') return { poly: product(p, q) };
      if (k.t === '^' && left.poly && right.expr && right.expr.t === 'num') {
        const power = right.expr.v;
        if (!Number.isInteger(power) || power < 0 || power > 8) fail('Use a differential operator of integer order from 1 to 8.');
        let result = [num(1)];
        for (let i = 0; i < power; i++) result = product(result, p);
        return { poly: result };
      }
      return invalid();
    }
    const result = visit(tree);
    return result.expr || invalid();
  }

  function scalar(k, x, values, params) {
    switch (k.t) {
      case 'num': return k.v;
      case 'const': return k.n === 'pi' ? Math.PI : Math.E;
      case 'par': return params[k.n];
      case 'der': return values[k.d];
      case 'var': return k.n === 'x' ? x : values[0];
      case 'neg': return -scalar(k.a, x, values, params);
      case 'fn': return RUN[k.n](scalar(k.a, x, values, params));
    }
    const a = scalar(k.a, x, values, params), b = scalar(k.b, x, values, params);
    switch (k.t) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      case '^': { const r = ratio(k.b); return r ? oddRoot(a, r[0], r[1]) : Math.pow(a, b); }
    }
    return NaN;
  }

  function readHigher(input, detected) {
    const raw = String(input == null ? '' : input);
    if (/\\partial\b|\u2202/.test(raw)) fail('This page reads ordinary differential equations in one independent variable.');
    const s = clean(raw).replace(/[\u2034]/g, "'''").replace(/[\u2057]/g, "''''");
    const dot = /\\ddot\s*(?:\{\s*([a-zA-Z])\s*\}|([a-zA-Z]))/g;
    // Only parentheses explicitly typed around the order denote y^(n).
    // A superscript such as y-squared, normalised by clean(), stays a power.
    const ordinal = /([A-Za-z])\s*\^\s*(?:\{\s*\((\d+)\)\s*\}|\((\d+)\))/g;
    const main = s.split(/[,;]/)[0];
    const operator = /D(?=\s*(?:\^|[+*)\-y]))/.test(main) && /=/.test(main) &&
      (!/[A-Za-z]\s*'|d\s*[A-Za-z]\s*[/}]|\\dot/.test(main) || /D\s*\^\s*[2-9]\s*\*?\s*y/.test(main));
    const hasHigher = /'{2,}|\\ddot|d\s*(?:\^\s*[({]?\s*)?[2-9]\s*[)}]?\s*[A-Za-z]/.test(s);
    const writtenOrder = Array.from(raw.matchAll(ordinal)).filter(m => Number(m[2] || m[3]) >= 2);
    if (!hasHigher && !operator && !writtenOrder.length) return null;
    if (raw.length > 500) fail('This equation is too long.');
    if (s.includes('@')) fail('The sign @ is not part of an equation.');
    let dep = null, ind = null;
    function names(y, x) {
      if (dep && dep !== y) fail('This page reads one unknown function at a time.');
      if (x && (x === y || ind && ind !== x)) fail('Use one independent variable for all the derivatives.');
      dep = y; if (x) ind = x;
    }
    function mark(y, d, x) {
      if (!Number.isInteger(d) || d > 8 || d < 1) fail('This page reads derivatives of orders 1 through 8.');
      detected.order = Math.max(detected.order, d);
      names(y, x);
      return ' @' + d + ' ';
    }
    let text = s.replace(dot, (_, a, b) => (a || b) + "''");
    text = text.replace(/(d[A-Za-z]?)\s*\^\s*(?:\{(\d+)\}|\((\d+)\))/g, (_, d, a, b) => d + '^' + (a || b))
      .replace(/\\frac\s*\{\s*(d\s*(?:\^?\d+\s*)?[A-Za-z])\s*\}\s*\{\s*(d\s*[A-Za-z](?:\s*\^?\d+)?)\s*\}/g, '$1/$2')
      .replace(/d\s*(?:\^?(\d+)\s*)?([A-Za-z])\s*\/\s*d\s*([A-Za-z])(?:\s*\^?(\d+))?/g, (_, n, y, x, m) => {
        if (+(n || 1) !== +(m || 1)) fail('The two derivative orders in the fraction must match.');
        return mark(y, +(n || 1), x);
      })
      .replace(/([A-Za-z])\s*('+)(?:\s*\(\s*([A-Za-z])\s*\))?/g, (_, y, primes, x) => mark(y, primes.length, x));
    if (operator) {
      names('y', 'x');
      for (const m of main.matchAll(/D\s*\^\s*[\{(]?\s*([2-8])/g)) detected.order = Math.max(detected.order, +m[1]);
    }
    const candidates = new Set(writtenOrder.map(m => m[1]));
    if (!dep && !operator && !hasHigher) {
      // With no derivative or equals sign, x^(2) is still an ordinary slope expression.
      if (!s.includes('=') || !candidates.has('y') && !/^\s*[A-Za-z]\s*\^\s*\{?\(/.test(s)) return null;
      dep = candidates.has('y') ? 'y' : writtenOrder[0][1];
    }
    if (candidates.has(dep)) {
      text = text.replace(ordinal, (all, y, a, b, at) => {
        if (y !== dep || +(a || b) < 2 || !raw.includes(all)) return all;
        // When an explicit first-order left side is present, its RHS still uses ordinary powers.
        if (!hasHigher && /^\s*@1\s*=/.test(text) && at > text.indexOf('=')) return all;
        return mark(y, +(a || b));
      });
    }
    if (!operator && !/@[2-8]/.test(text)) return null;
    const groups = split(tokenize(text, true), ',;').filter(g => g.length);
    const conditions = [], given = {}, constants = {}, renamed = {};
    let equation;
    for (const group of groups) {
      const c = condition(group), v = c || group[0].n === dep || group[0].n?.startsWith('@') ? null : value(group);
      if (c) {
        const n = group[0].n;
        if (n !== dep && n[0] !== '@') fail('Conditions must refer to the same unknown function as the equation.');
        conditions.push({ d: n[0] === '@' ? Number(n.slice(1)) : 0, x: c[0], value: c[1] });
      } else if (v) given[v[0]] = v[1];
      else if (!group.some(k => k.t === 'rel')) {
        if (equation) fail('This page reads one ordinary differential equation at a time.');
        equation = group;
      }
    }
    if (!equation) fail('Type one ordinary differential equation.');
    ind = ind || (dep === 'x' || dep !== 't' && equation.some(k => k.n === 't') ? 't' : 'x');
    if (dep !== 'y') renamed[dep] = 'y';
    if (ind !== 'x') renamed[ind] = 'x';
    const sides = split(equation, '=');
    if (sides.length !== 2 || sides.some(side => !side.length)) fail('Write one equation with a single equals sign.');
    const trees = sides.map(tokens => {
      // Keep the argument of the dependent function distinct from multiplication.
      for (let i = 0; i + 3 < tokens.length; i++) {
        if (tokens[i].t !== 'id' || tokens[i + 1].t !== '(' || tokens[i + 2].t !== 'id') continue;
        const arg = tokens[i + 2].n;
        if (tokens[i + 3].t === ',') fail('This page reads one ordinary differential equation in one independent variable.');
        if (tokens[i + 3].t !== ')' || arg !== ind && !/^[xyt]$/.test(arg)) continue;
        if (tokens[i].n === dep || tokens[i].n[0] === '@') {
          if (arg !== ind) fail('Use one independent variable for all the derivatives.');
          tokens.splice(i + 1, 3);
        } else if (tokens[i].n !== ind) fail('This page reads one unknown function at a time.');
      }
      const tree = parse(tokens, { [dep]: true });
      each(tree, k => {
        if (k.t !== 'var') return;
        if (k.n[0] === '@') { k.t = 'der'; k.d = Number(k.n.slice(1)); }
        else if (k.n === dep) k.n = 'y';
        else if (k.n === ind) k.n = 'x';
        else if (!(operator && k.n === 'D')) {
          k.t = 'par'; constants[k.n] = given[k.n];
        }
      });
      const expanded = operator ? expandOperators(tree) : tree;
      each(expanded, k => { if (k.t === 'der') detected.order = Math.max(detected.order, k.d); });
      return expanded;
    });
    const [L, R] = trees;
    let order = 0;
    trees.forEach(tree => each(tree, k => { if (k.t === 'der') order = Math.max(order, k.d); }));
    const display = plain(L) + ' = ' + plain(R);
    if (order < 2) {
      if (operator && order === 1) return build(display + Object.entries(given).map(([k,v]) => ', ' + k + '=' + v).join('') +
        conditions.map(c => ', y(' + c.x + ')=' + c.value).join(''));
      fail('Write an equation containing a derivative.');
    }
    if (conditions.some(c => c.d >= order)) fail('Use boundary or initial data below the order of the equation.');
    const givenConstants = {}, testValues = {}, occupied = new Set(Object.values(given));
    let candidate = 2;
    function nextPrime() {
      for (;;) {
        const p = candidate++;
        if (occupied.has(p)) continue;
        let d = 2;
        while (d * d <= p && p % d) d++;
        if (d * d > p) return p;
      }
    }
    const alphabetic = (a,b) => a.localeCompare(b,'en',{sensitivity:'base'}) || (a<b ? -1 : 1);
    for (const name of Object.keys(constants).sort(alphabetic)) {
      if (Object.hasOwn(given, name)) givenConstants[name] = given[name];
      else constants[name] = testValues[name] = nextPrime();
    }
    const terms = [];
    function collect(k, sign) {
      if (k.t === '+' || k.t === '-') { collect(k.a, sign); collect(k.b, k.t === '+' ? sign : -sign); }
      else terms.push([k, sign]);
    }
    collect(L, 1); collect(R, -1);
    // A common multiplier may enclose a sum: its largest term still sets the
    // tolerance when two large terms inside those parentheses cancel.
    function magnitude(k, x, jet, params) {
      if (k.t === '+' || k.t === '-') return Math.max(magnitude(k.a, x, jet, params), magnitude(k.b, x, jet, params));
      if (k.t === 'neg') return magnitude(k.a, x, jet, params);
      if (k.t === '*') return magnitude(k.a, x, jet, params) * magnitude(k.b, x, jet, params);
      if (k.t === '/') return magnitude(k.a, x, jet, params) / Math.abs(scalar(k.b, x, jet, params));
      return Math.abs(scalar(k, x, jet, params));
    }
    function evaluate(x, jet, params) {
      let residual = 0, scale = 0;
      for (const [k, sign] of terms) {
        const v = scalar(k, x, jet, params);
        residual += sign * v; scale = Math.max(scale, magnitude(k, x, jet, params));
      }
      return { residual, scale };
    }
    function key(assignments = {}) {
      const letters = Object.keys(constants).filter(n => !Object.hasOwn(assignments,n)).sort(), probes = [];
      const params = {...assignments, ...Object.fromEntries(letters.map((n, i) => [n, 1.3 + 0.41 * i]))};
      for (const [x, y] of PLACES) {
        const row = Array.from({ length: 7 }, (_, j) => {
          const jet = Array.from({ length: order + 1 }, (_, k) => y + 2 * Math.sin((j + 1.1) * (k + 1.7) + x));
          return evaluate(x, jet, params).residual;
        });
        probes.push(...row);
      }
      // Cancel one constant multiplier across the entire equation. Cancelling
      // a separate multiplier at each x would erase zeros of a leading coefficient.
      const pivot = probes.reduce((best, v) => finite(v) && Math.abs(v) > Math.abs(best) ? v : best, 0);
      const values = pivot ? probes.map(v => finite(v) ? Number((v / pivot).toPrecision(8)) : '_').join(',') : display;
      return 'h' + order + '-' + hash(letters.join() + '|' + values);
    }
    // Reuse the reader's affine decomposition with one marker for each derivative.
    // The first entry is the free term, then the coefficients of y through y^(n).
    const markers = Array.from({length:order+1}, (_, i) => '__jet' + i);
    function markJet(k) {
      if (k.t === 'der' || k.t === 'var' && k.n === 'y') return {t:'var', n:markers[k.d || 0]};
      if (!k.a) return k;
      return {...k, a:markJet(k.a), ...(k.b && {b:markJet(k.b)})};
    }
    const marked = markJet(sub(L,R)), affine = linear(marked, markers);
    const linearCoefficients = affine && [affine[0], ...markers.map(m => linear(marked,[m])[1])].map(plain);
    const highest = [markers[order]];
    // An odd integer power of an affine expression also has only one real inverse.
    const singleHighest = !!linear(marked, highest) || trees.some((side, i) =>
      side.t === '^' && side.b.t === 'num' && Number.isSafeInteger(side.b.v) && side.b.v % 2 === 1 &&
      !has(markJet(trees[1-i]), highest) && !!linear(markJet(side.a), highest));
    const residualExpressions = () => terms.map(([k, sign]) => [plain(markJet(k)), sign]);
    return { ok: true, order, plain: display, tex: tex(L) + '=' + tex(R), renamed, constants, givenConstants, testValues, conditions, linearCoefficients, singleHighest, residualExpressions,
      initial: [], residual: (x, jet) => evaluate(x, jet, constants).residual,
      residualTerms: (x, jet) => evaluate(x, jet, constants), key };
  }

  // Typed otherwise, meant the same. y" is y'' (one key on a phone). y_2 and y with a small 2 are
  // y'' in many Indian textbooks: only in an equation where no derivative is written in another
  // way. y^iv is the fourth one. "and", "with", "where" lead to a condition.
  function asTyped(input) {
    let s = String(input == null ? '' : input).replace(/["\u201c\u201d]/g, "''")
      .replace(/([A-Za-z])\s*\^\s*(?:iv\b|\{\s*\(?\s*iv\s*\)?\s*\}|\(\s*iv\s*\))/gi, "$1''''")
      .replace(/[\s,;]+(?:and|with|where|given(?:\s+that)?|when|if|such\s+that|subject\s+to)\s+(?=[A-Za-z][^=,;]*=)/gi, ', ');
    if (s.includes('=') && !/['\u2019\u2032-\u2034\u2057D]|\\d?dot|\\prime|d\s*\^?\s*[({]?\s*\d*\s*[)}]?\s*[A-Za-z]\s*[}/]/.test(s)) {
      s = s.replace(/y\s*(?:_\s*(?:\{\s*([1-8])\s*\}|([1-8]))|([\u2081-\u2088]))(?!\d)/g,
        (_, m, n, small) => 'y' + "'".repeat(+(m || n || small.charCodeAt(0) - 0x2080)));
    }
    return s;
  }

  function read(typed) {
    const text = asTyped(typed);
    const detected = { order: 1 };
    try { return readHigher(text, detected) || build(text); }
    catch (e) {
      // Somebody else may be able to read what this program cannot - but only if it is an
      // equation: with an = or with a derivative in it.
      var equation = /=|['\u2019\u2032]|\bd\s?[a-zA-Z]\b|\\dot|\\prime/.test(String(typed));
      return { ok: false, error: e && e.reader ? e.message : 'I cannot read this equation.',
        unknown: equation && (!e || !e.reader || !!e.unknown), ...(detected.order > 1 && { order: detected.order }) };
    }
  }

  root.DFRead = { read: read };
})(typeof globalThis !== 'undefined' ? globalThis : this);
