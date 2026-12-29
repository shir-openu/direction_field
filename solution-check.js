/* solution-check.js - checks a closed-form solution against the differential equation itself.

   Why this exists (2026-12-28): a full solution has to be checked by at least two methods, and
   the strongest one is a real numeric one - solve the equation another way, by Runge-Kutta as
   the direction field already does, and see whether the analytic solution agrees. It runs here, on the student's device, from the equation alone: it costs
   no tokens and it does not depend on the model that wrote the solution.

   For higher orders verifyHigher differentiates the explicit formula by Taylor
   arithmetic, substitutes it into the ODE and uses mixed derivatives to test
   constant independence. Typed boundary data are checked on the particular formula.

   What is checked, for y' = f(x,y) and a general solution given as
     C_of_x_and_y   an expression of x and y that is constant along every solution curve
     y_of_x_and_C   the same solution solved for y (optional)
   1. SLOPE    the slope the formula gives, -(dC/dx)/(dC/dy) or dy/dx, against f: at each
               point, and at one more point further along its curve.
   2. CURVE    RK4 from each point, twice (step h and h/2). Along a true solution the
               distance between the numeric curve and the formula's curve is only the error
               of RK4, which falls about 16 times when the step is halved. A wrong formula
               leaves a distance that does not move when the step shrinks. The fall in error
               is the signal, not its size. The distance is |C(x,y) - C0| / |grad C|: it does
               not depend on how the formula is scaled, and a formula that is flat - true of
               every point, like "0" - is never called right. Where the solution changes too
               fast for h = 0.02 to be reliable, the check is made at h = 0.005.
   3. SINGULAR a singular solution y = s(x) is put into the equation at many x.
   A point is called right only when nothing speaks against it: if the form solved for y
   leaves the numeric curve while the form solved for C follows it, the point is undecided.

   The formulas come from a language model, so they are never handed to eval or Function:
   compile() below is a small parser for arithmetic and nothing else.

   Loaded by index.html as a plain script (window.DFCheck) and imported by the Node tests
   (globalThis.DFCheck). */
(function (root) {
  'use strict';

  var FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan,
    arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sec: function (v) { return 1 / Math.cos(v); },
    csc: function (v) { return 1 / Math.sin(v); },
    sech: function (v) { return 1 / Math.cosh(v); }, csch: function (v) { return 1 / Math.sinh(v); },
    cot: function (v) { return 1 / Math.tan(v); },
    asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh, coth: function (v) { return 1 / Math.tanh(v); },
    exp: Math.exp, ln: Math.log, log: Math.log, log10: Math.log10,
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs
  };
  var CONSTS = { pi: Math.PI, e: Math.E };

  function finite(v) { return typeof v === 'number' && isFinite(v); }

  /* ---------- the expression language ---------- */
  function tokenize(src) {
    var s = String(src), i = 0, out = [], m;
    while (i < s.length) {
      var c = s.charAt(i);
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
      m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
      if (m) { out.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue; }
      m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(s.slice(i));
      if (m) { out.push({ t: 'id', v: m[0] }); i += m[0].length; continue; }
      if ('+-*/^(),'.indexOf(c) >= 0) { out.push({ t: c }); i++; continue; }
      throw new Error('unexpected character "' + c + '"');
    }
    return out;
  }

  // compile('C*exp(x^2) - x^2 - 1', ['x','C']) -> function ({x, C}) -> number
  const formulaLimit = series => series == null ? 600 : 4096;
  function parseFormula(src, vars, limit = 600, allowQuadrature = false) {
    if (typeof src !== 'string' || !src.trim()) throw new Error('empty expression');
    if (src.length > limit) throw new Error('expression too long');
    var toks = tokenize(src.replace(/\u2212/g, '-').replace(/[\u00b7\u00d7]/g, '*').replace(/\*\*/g, '^'));
    var pos = 0;
    let inIntegral = false, boundT = false, integrals = 0;
    function peek() { return toks[pos]; }
    function show(k) { return !k ? 'end' : (k.t === 'id' || k.t === 'num') ? String(k.v) : k.t; }
    function startsAtom(k) { return !!k && (k.t === 'num' || k.t === 'id' || k.t === '('); }

    function expr() {
      var left = term();
      for (;;) {
        var k = peek();
        if (!k || (k.t !== '+' && k.t !== '-')) return left;
        pos++;
        left = { t: k.t, a: left, b: term() };
      }
    }
    function term() {
      var left = unary();
      for (;;) {
        var k = peek();
        if (k && (k.t === '*' || k.t === '/')) {
          pos++;
          left = { t: k.t, a: left, b: unary() };
        } else if (startsAtom(k)) {          // 2x, 3(x+1), (x)(y)
          left = { t: '*', a: left, b: power() };
        } else return left;
      }
    }
    function unary() {
      var k = peek();
      if (k && k.t === '-') { pos++; return { t: 'neg', a: unary() }; }
      if (k && k.t === '+') { pos++; return unary(); }
      return power();
    }
    function power() {                        // -x^2 is -(x^2); 2^-x and x^2^3 = x^(2^3) both work
      var base = atom(), k = peek();
      if (k && k.t === '^') {
        pos++;
        var r = oddRatio(), ex = unary();
        // x^(1/3) is a real root for a negative x too, as in equation-reader.js.
        return { t: '^', a: base, b: ex, ratio: r };
      }
      return base;
    }
    function oddRatio() {                     // (p/q) or (-p/q) with an odd q, right after the ^
      var i = pos, p, q, minus = 1;
      if (!toks[i] || toks[i++].t !== '(') return null;
      if (toks[i] && toks[i].t === '-') { minus = -1; i++; }
      p = toks[i++]; if (!p || p.t !== 'num' || !toks[i] || toks[i++].t !== '/') return null;
      q = toks[i++]; if (!q || q.t !== 'num' || !toks[i] || toks[i].t !== ')') return null;
      return p.v % 1 || q.v % 1 || q.v < 3 || q.v % 2 === 0 ? null : [minus * p.v, q.v];
    }
    function atom() {
      var k = peek();
      if (!k) throw new Error('the expression ends too soon');
      if (k.t === 'num') { pos++; return k; }
      if (k.t === '(') {
        pos++; var inner = expr();
        if (!peek() || peek().t !== ')') throw new Error('missing ")"');
        pos++; return inner;
      }
      if (k.t === 'id') {
        pos++;
        var name = k.v, nx = peek();
        // int0(f(t), z) denotes the definite integral from zero to z. Its
        // integrand has just one local variable. Nested integrals are excluded.
        if (name === 'int0' && allowQuadrature && nx && nx.t === '(') {
          if (inIntegral || ++integrals > 3) throw Error('too many or nested integrals');
          pos++; inIntegral = boundT = true;
          const body = expr();
          if (!peek() || peek().t !== ',') throw Error('expected int0(f(t), upper)');
          pos++; boundT = false;
          const upper = expr();
          if (!peek() || peek().t !== ')') throw Error('missing ")" after integral');
          pos++; inIntegral = false;
          return { t: 'integral', a: body, b: upper };
        }
        if (boundT ? name === 't' : vars.indexOf(name) >= 0) return { t: 'var', name: name };
        var fn = Object.prototype.hasOwnProperty.call(FUNCS, name.toLowerCase()) ? FUNCS[name.toLowerCase()] : null;
        if (fn && nx && nx.t === '(') {
          pos++; var arg = expr();
          if (!peek() || peek().t !== ')') throw new Error('missing ")" after ' + name + '(');
          pos++; return { t: 'fn', name: name.toLowerCase(), a: arg };
        }
        if (Object.prototype.hasOwnProperty.call(CONSTS, name)) return { t: 'num', v: CONSTS[name] };
        throw new Error('unknown name "' + name + '"');
      }
      throw new Error('unexpected "' + show(k) + '"');
    }
    var f = expr();
    if (pos !== toks.length) throw new Error('unexpected "' + show(toks[pos]) + '"');
    return f;
  }

  function realPower(base, exponent, ratio) {
    if (!ratio) return Math.pow(base, exponent);
    const magnitude = Math.pow(Math.abs(base), exponent);
    return base < 0 && ratio[0] % 2 ? -magnitude : magnitude;
  }
  function compile(src, vars) {
    function build(k) {
      if (k.t === 'num') return () => k.v;
      if (k.t === 'var') return env => env[k.name];
      const a = build(k.a);
      if (k.t === 'neg') return env => -a(env);
      if (k.t === 'fn') return env => FUNCS[k.name](a(env));
      const b = build(k.b);
      if (k.t === 'integral') {
        const memo = new Map();
        return env => {
          const end = b(env);
          if (!memo.has(end)) {
            if (memo.size >= 128) memo.delete(memo.keys().next().value);
            memo.set(end, integralFromZero(t => a({t}), end));
          }
          return memo.get(end);
        };
      }
      switch (k.t) {
        case '+': return env => a(env) + b(env);
        case '-': return env => a(env) - b(env);
        case '*': return env => a(env) * b(env);
        case '/': return env => a(env) / b(env);
        case '^': return env => realPower(a(env), b(env), k.ratio);
      }
    }
    return build(parseFormula(src, vars, 600, true));
  }

  // Composite eight-point Gauss-Legendre quadrature. Refine once at least;
  // a nonfinite sample or failure to converge cannot certify a solution.
  function integralFromZero(f, end) {
    if (!finite(end) || !finite(f(0)) || !finite(f(end))) return NaN;
    if (end === 0) return 0;
    const nodes = [.1834346424956498,.525532409916329,.7966664774136267,.9602898564975363];
    const weights = [.362683783378362,.3137066458778873,.2223810344533745,.1012285362903763];
    let previous = NaN;
    for (let panels = 1; panels <= 16; panels *= 2) {
      const half = end / (2 * panels);
      let sum = 0;
      for (let j = 0; j < panels; j++) {
        const mid = (2*j + 1)*half;
        if (!finite(f(mid)) || !finite(f(2*j*half))) return NaN;
        for (let i = 0; i < nodes.length; i++) {
          const d = half * nodes[i];
          sum += weights[i] * (f(mid-d) + f(mid+d));
        }
      }
      const value = half * sum;
      if (!finite(value)) return NaN;
      if (Math.abs(value-previous) <= 2e-13*(1+Math.abs(value))) return value;
      previous = value;
    }
    return NaN;
  }

  // Coefficient k is f^(k)(x)/k!. All operations are truncated at the requested
  // order. With a parameter selected, a second series carries the exact partial
  // derivative by that parameter, including all its mixed derivatives in x.
  function taylor(n, exactQuarterTurns = false) {
    const constant = v => [v, ...Array(n).fill(0)], one = constant(1);
    const scale = (a, v) => a.map(z => z * v);
    const add = (a, b, sign = 1) => a.map((v, i) => v + sign * b[i]);
    function multiply(a, b) {
      const out = constant(0);
      for (let k = 0; k <= n; k++) for (let i = 0; i <= k; i++) out[k] += a[i] * b[k-i];
      return out;
    }
    function divide(a, b) {
      const out = constant(0);
      for (let k = 0; k <= n; k++) {
        let v = a[k];
        for (let i = 1; i <= k; i++) v -= b[i] * out[k-i];
        out[k] = v / b[0];
      }
      return out;
    }
    // If F'(u) is known, integrate F'(u(x))*u'(x) with known constant F(u0).
    function integrate(a, derivative, first) {
      const out = constant(first);
      for (let k = 1; k <= n; k++) {
        for (let i = 1; i <= k; i++) out[k] += i * a[i] * derivative[k-i];
        out[k] /= k;
      }
      return out;
    }
    function exp(a) {
      const out = constant(Math.exp(a[0]));
      for (let k = 1; k <= n; k++) {
        for (let i = 1; i <= k; i++) out[k] += i * a[i] * out[k-i];
        out[k] /= k;
      }
      return out;
    }
    function fixedPower(a, p, ratio) {
      if (Number.isInteger(p) && Math.abs(p) <= 1024) {
        let m = Math.abs(p), out = one, base = a;
        while (m) {
          if (m % 2) out = multiply(out, base);
          m = Math.floor(m / 2);
          if (m) base = multiply(base, base);
        }
        return p < 0 ? divide(one, out) : out;
      }
      const out = constant(realPower(a[0], p, ratio));
      for (let k = 1; k <= n; k++) {
        for (let i = 1; i <= k; i++) out[k] += ((p + 1) * i - k) * a[i] * out[k-i];
        out[k] /= k * a[0];
      }
      return out;
    }
    function sincos(a, hyperbolic) {
      const s = constant((hyperbolic ? Math.sinh : Math.sin)(a[0]));
      const c = constant((hyperbolic ? Math.cosh : Math.cos)(a[0]));
      // At a typed boundary such as pi, a known zero must not masquerade as a
      // tiny independent column. Never snap a nearby angle or a tiny interval.
      if (exactQuarterTurns && !hyperbolic) {
        const k = Math.round(a[0] / (Math.PI/2));
        if (Math.abs(k) < 1e6 && a[0] === k*(Math.PI/2)) {
          const quarter = (k%4+4)%4;
          s[0] = [0,1,0,-1][quarter];
          c[0] = [1,0,-1,0][quarter];
        }
      }
      for (let k = 1; k <= n; k++) {
        for (let i = 1; i <= k; i++) {
          s[k] += i * a[i] * c[k-i]; c[k] += i * a[i] * s[k-i];
        }
        s[k] /= k; c[k] /= hyperbolic ? k : -k;
      }
      return [s, c];
    }
    function unary(name, a) {
      if (name === 'exp') { const v = exp(a); return [v, v]; }
      if (name === 'abs') {
        const sign = a[0] === 0 ? NaN : Math.sign(a[0]);
        return [scale(a, sign), constant(sign)];
      }
      if (name === 'sqrt' || name === 'cbrt') {
        const p = name === 'sqrt' ? 0.5 : 1/3;
        const v = fixedPower(a, p, name === 'cbrt' ? [1, 3] : null);
        return [v, scale(divide(v, a), p)];
      }
      if (/^(sin|cos|tan|cot|sec|csc)h?$/.test(name)) {
        const hyper = name.endsWith('h'), [s, c] = sincos(a, hyper);
        switch (hyper ? name.slice(0, -1) : name) {
          case 'sin': return [s, c];
          case 'cos': return [c, hyper ? s : scale(s, -1)];
          case 'tan': return [divide(s, c), divide(one, multiply(c, c))];
          case 'cot': return [divide(c, s), scale(divide(one, multiply(s, s)), -1)];
          case 'sec': return [divide(one, c), scale(divide(s, multiply(c, c)), hyper ? -1 : 1)];
          case 'csc': return [divide(one, s), scale(divide(c, multiply(s, s)), -1)];
        }
      }
      let slope;
      switch (name) {
        case 'ln': case 'log': slope = divide(one, a); break;
        case 'log10': slope = scale(divide(one, a), 1 / Math.LN10); break;
        case 'asin': case 'arcsin': case 'acos': case 'arccos':
          slope = fixedPower(add(one, multiply(a, a), -1), -0.5);
          if (name.endsWith('cos')) slope = scale(slope, -1);
          break;
        case 'atan': case 'arctan': slope = divide(one, add(one, multiply(a, a))); break;
        case 'asinh': slope = fixedPower(add(one, multiply(a, a)), -0.5); break;
        case 'acosh': slope = fixedPower(add(multiply(a, a), one, -1), -0.5); break;
        case 'atanh': slope = divide(one, add(one, multiply(a, a), -1)); break;
        default: throw new Error('unsupported Taylor function ' + name);
      }
      return [integrate(a, slope, FUNCS[name](a[0])), slope];
    }
    return function evaluate(k, env, parameter) {
      if (k.t === 'num') return { v: constant(k.v) };
      if (k.t === 'var') {
        if (Array.isArray(env[k.name])) return {v:env[k.name]};
        const v = constant(env[k.name]);
        if (n && k.name === 'x') v[1] = 1;
        return { v, c: k.name === parameter ? one : null };
      }
      const a = evaluate(k.a, env, parameter);
      if (k.t === 'neg') return { v: scale(a.v, -1), c: a.c && scale(a.c, -1) };
      if (k.t === 'fn') {
        const [v, slope] = unary(k.name, a.v);
        return { v, c: a.c && multiply(slope, a.c) };
      }
      const b = evaluate(k.b, env, parameter);
      function sum(u, v, sign = 1) { return u && v ? add(u, v, sign) : u || (v && scale(v, sign)); }
      if (k.t === '+' || k.t === '-') {
        const sign = k.t === '+' ? 1 : -1;
        return { v: add(a.v, b.v, sign), c: sum(a.c, b.c, sign) };
      }
      if (k.t === '*') return { v: multiply(a.v, b.v), c: sum(a.c && multiply(a.c, b.v), b.c && multiply(a.v, b.c)) };
      if (k.t === '/') {
        const v = divide(a.v, b.v), top = sum(a.c, b.c && multiply(v, b.c), -1);
        return { v, c: top && divide(top, b.v) };
      }
      const fixed = b.v.slice(1).every(v => v === 0);
      const v = fixed ? fixedPower(a.v, b.v[0], k.ratio) : exp(multiply(b.v, unary('ln', a.v)[0]));
      let da;
      if (a.c) {
        const p = b.v[0];
        const slope = fixed && p === 0 ? constant(0) : fixed && Number.isInteger(p) ? scale(fixedPower(a.v, p - 1), p) : divide(multiply(b.v, v), a.v);
        da = multiply(a.c, slope);
      }
      return { v, c: sum(da, b.c && multiply(multiply(b.c, v), unary('ln', a.v)[0])) };
    };
  }

  // Nonzero Wronskian, by pivoted elimination. Scaling each column first
  // makes the rank independent of the units of each integration constant.
  function independent(columns) {
    const n = columns.length;
    if (columns.some(c => !c || !c.slice(0,n).every(finite))) return false;
    const scales = columns.map(c => Math.max(...c.slice(0,n).map(Math.abs)));
    if (scales.includes(0)) return false;
    const m = Array.from({ length: n }, (_, i) => columns.map((c, j) => c[i] / scales[j]));
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let i = k+1; i < n; i++) if (Math.abs(m[i][k]) > Math.abs(m[p][k])) p = i;
      if (Math.abs(m[p][k]) <= 1e-10) return false;
      [m[k], m[p]] = [m[p], m[k]];
      for (let i = k+1; i < n; i++) {
        const factor = m[i][k] / m[k][k];
        for (let j = k+1; j < n; j++) m[i][j] -= factor * m[k][j];
      }
    }
    return true;
  }

  // Structural certificate: the coefficients of the integration constants may be
  // arbitrary functions of x, but must not themselves depend on those constants.
  function constantDegree(k, names) {
    if (!k.a) return k.t === 'var' && names.includes(k.name) ? 1 : 0;
    const a = constantDegree(k.a, names);
    if (k.t === 'neg') return a;
    if (k.t === 'fn') return a ? Infinity : 0;
    const b = constantDegree(k.b, names);
    if (k.t === '+' || k.t === '-') return Math.max(a,b);
    if (k.t === '*') return a+b;
    if (k.t === '/') return b ? Infinity : a;
    if (!a && !b) return 0;
    return k.b.t === 'num' && k.b.v === 1 ? a : Infinity;
  }

  // Rows and columns arrive in their natural units. Values close to, but not
  // at, floating-point noise leave the rank undecided.
  function matrixRank(rows) {
    const m = rows.map(row => row.slice());
    let rank = 0;
    for (let j = 0; j < m[0].length && rank < m.length; j++) {
      let p = rank;
      for (let i = rank+1; i < m.length; i++) if (Math.abs(m[i][j]) > Math.abs(m[p][j])) p = i;
      const pivot = Math.abs(m[p][j]);
      if (!finite(pivot)) return null;
      if (pivot === 0) continue;
      if (pivot < 1e-10) return null;
      [m[rank],m[p]] = [m[p],m[rank]];
      for (let i = rank+1; i < m.length; i++) {
        const ratio = m[i][j]/m[rank][j];
        for (let k = j+1; k < m[i].length; k++) m[i][k] -= ratio*m[rank][k];
      }
      rank++;
    }
    return rank;
  }

  function boundaryRanks(ode, general, names, factorial) {
    const rows = [], rhs = [], scales = names.map(() => 0);
    const evaluate = taylor(ode.order, true);
    const origin = Object.fromEntries(names.map(c => [c,0]));
    let rhsScale = 0;
    for (const condition of ode.conditions) {
      const env = {...ode.constants, ...origin, x:condition.x}, d = condition.d;
      const offsetJet = evaluate(general,env).v.slice(0,names.length).map((v,k) => v*factorial[k]);
      const offset = offsetJet[d];
      const row = names.map((name,j) => {
        const jet = evaluate(general,env,name).c;
        if (!jet) return 0;
        // sin(pi) is roundoff, not a whole column to normalize to one.
        for (let k=0; k<names.length; k++) scales[j] = Math.max(scales[j], Math.abs(jet[k]*factorial[k]));
        return jet[d] * factorial[d];
      });
      if (![...offsetJet,...row,...scales].every(finite)) return null;
      rows.push(row); rhs.push(condition.value-offset);
      rhsScale = Math.max(rhsScale, Math.abs(condition.value), ...offsetJet.map(Math.abs));
    }
    const normalized = rows.map(row => row.map((a,j) => a/(scales[j] || 1)));
    const rank = matrixRank(normalized);
    const augmented = matrixRank(normalized.map((row,i) => [...row, rhs[i]/(rhsScale || 1)]));
    if (rank === null || augmented === null) return null;
    return {rank, augmented, count: augmented > rank ? 'none' : rank === names.length ? 'one' : 'infinitely many'};
  }

  function dimensionAt(tree, env, names, evaluate) {
    const cols = names.map(name => evaluate(tree,env,name).c?.slice(0,names.length) || names.map(() => 0));
    const scales = cols.map(col => Math.max(...col.map(Math.abs)) || 1);
    return matrixRank(names.map((_,i) => cols.map((col,j) => col[i]/scales[j])));
  }

  // Fit the actual typed derivative values using their analytic partial derivatives
  // with respect to the integration constants. Scale the columns before elimination.
  function caseStep(rows, residuals) {
    const count=rows[0].length;
    const scales=Array.from({length:count},(_,j)=>Math.hypot(...rows.map(row=>row[j])));
    if (scales.some(s=>!finite(s) || !s)) return null;
    const cols=scales.map((s,j)=>rows.map(row=>row[j]/s));
    const dot=(a,b)=>a.reduce((sum,v,k)=>sum+v*b[k],0);
    const matrix=cols.map(col=>[...cols.map(other=>dot(col,other)),-dot(col,residuals)]);
    for (let j=0;j<count;j++) {
      let p=j;
      for (let i=j+1;i<count;i++) if (Math.abs(matrix[i][j])>Math.abs(matrix[p][j])) p=i;
      if (Math.abs(matrix[p][j])<1e-12) return null;
      [matrix[p],matrix[j]]=[matrix[j],matrix[p]];
      for (let i=j+1;i<count;i++) {
        const ratio=matrix[i][j]/matrix[j][j];
        for (let k=j+1;k<=count;k++) matrix[i][k]-=ratio*matrix[j][k];
      }
    }
    const step=Array(count).fill(0);
    for (let j=count-1;j>=0;j--) {
      let rhs=matrix[j][count];
      for (let k=j+1;k<count;k++) rhs-=matrix[j][k]*step[k];
      step[j]=rhs/matrix[j][j];
    }
    return step.map((v,j)=>v/scales[j]);
  }

  function caseWitness(tree,ode,names,factorial,seeds) {
    const active=names.filter(name=>constantDegree(tree,[name])!==0);
    const evaluate=taylor(ode.order,true);
    function at(values,withJacobian) {
      const env={...ode.constants,...Object.fromEntries(active.map((c,j)=>[c,values[j]]))};
      const residual=[], rows=[];
      for (const {d,x,value} of ode.conditions) {
        env.x=x;
        const scale=Math.max(1,Math.abs(value));
        residual.push((evaluate(tree,env).v[d]*factorial[d]-value)/scale);
        if (withJacobian) rows.push(active.map(c=>(evaluate(tree,env,c).c?.[d] ?? 0)*factorial[d]/scale));
      }
      return {env,residual,rows,size:Math.max(...residual.map(Math.abs))};
    }
    if (!active.length) {
      const data=at([],false);
      return data.size<=64*Number.EPSILON ? data.env : null;
    }
    const tried=new Set();
    for (const seed of seeds) {
      let values=active.map(c=>seed[c]);
      if (tried.has(values.join('|'))) continue;
      tried.add(values.join('|'));
      for (let i=0;i<32;i++) {
        const {env,residual,rows,size}=at(values,true);
        if (!finite(size)) break;
        if (size===0) return env;
        const step=caseStep(rows,residual);
        if (!step || !step.every(finite)) break;
        if (size<=64*Number.EPSILON && step.every((v,j)=>Math.abs(v)<=1e-9*(1+Math.abs(values[j])))) return env;
        let improved=false;
        for (let fraction=1;fraction>=1/64;fraction/=2) {
          const next=values.map((v,j)=>v+fraction*step[j]);
          if (at(next,false).size<size) { values=next; improved=true; break; }
        }
        if (!improved) break;
      }
    }
    return null;
  }

  // Finite sums of a*z^p*log(|z|)^l, z=x-about. Keep the magnitude of the
  // contributions to each coefficient so cancellation has its own roundoff scale.
  function addTerm(poly, p, l, a) {
    if (!finite(p) || !finite(a)) throw Error('non-finite series coefficient');
    if (!a) return;
    // Only the name of a power is rounded. A rounded 1/3 itself would leave a residual in every recursion.
    const key = Number(p.toPrecision(13)) + ':' + l, term = poly.get(key);
    if (term) { term.a += a; term.scale += Math.abs(a); }
    else poly.set(key,{p,l,a,scale:Math.abs(a)});
    if (poly.size > 1024) throw Error('series expansion exceeds the checker capacity');
  }
  function monomial(p, a, l=0) {
    const poly = new Map();
    addTerm(poly,p,l,a);
    return poly;
  }
  function plusPoly(left,right,sign=1) {
    const out = new Map();
    for (const t of left.values()) addTerm(out,t.p,t.l,t.a);
    for (const t of right.values()) addTerm(out,t.p,t.l,sign*t.a);
    return out;
  }
  function timesPoly(left,right) {
    const out = new Map();
    for (const u of left.values()) for (const v of right.values()) addTerm(out,u.p+v.p,u.l+v.l,u.a*v.a);
    return out;
  }
  function derivativePoly(poly) {
    const out = new Map();
    for (const t of poly.values()) {
      addTerm(out,t.p-1,t.l,t.p*t.a);
      if (t.l) addTerm(out,t.p-1,t.l-1,t.l*t.a);
    }
    return out;
  }
  const nonzeroTerms = poly => [...poly.values()].filter(t => t.a !== 0);
  function powerPoly(poly, exponent, ratio) {
    const terms = nonzeroTerms(poly);
    if (!terms.length) return monomial(0,Math.pow(0,exponent));
    if (terms.length === 1) {
      const t = terms[0];
      if (t.l && (!Number.isInteger(exponent) || exponent < 0)) throw Error('unsupported logarithmic exponent');
      return monomial(t.p*exponent,realPower(t.a,exponent,ratio),t.l*exponent);
    }
    if (!Number.isSafeInteger(exponent) || exponent < 0) throw Error('expected a finite polynomial or a Frobenius factor');
    let out=monomial(0,1), base=poly;
    for (let k=exponent; k; k=Math.floor(k/2)) {
      if (k%2) out=timesPoly(out,base);
      if (k>1) base=timesPoly(base,base);
    }
    return out;
  }
  function polynomial(tree,env,about,side=1) {
    function expand(k) {
      if (k.t==='num') return monomial(0,k.v);
      if (k.t==='var') return k.name==='x' ? plusPoly(monomial(0,about),monomial(1,side)) : monomial(0,env[k.name]);
      const logAbs=k.t==='fn' && /^(ln|log)$/.test(k.name) && k.a.t==='fn' && k.a.name==='abs';
      const left=expand(logAbs ? k.a.a : k.a);
      if (k.t==='neg') return timesPoly(monomial(0,-1),left);
      if (k.t==='fn') {
        const terms=nonzeroTerms(left);
        if (terms.every(t=>!t.p && !t.l)) return monomial(0,FUNCS[k.name](terms[0]?.a || 0));
        // The expansion variable is positive distance to the centre on the chosen side.
        if (k.name==='abs' && terms.length===1 && !terms[0].l) return monomial(terms[0].p,Math.abs(terms[0].a));
        if (k.name==='sqrt' || k.name==='cbrt') return powerPoly(left,k.name==='sqrt' ? .5 : 1/3,k.name==='cbrt' ? [1,3] : null);
        if (/^(ln|log)$/.test(k.name) && terms.length===1 && !terms[0].l) {
          const t=terms[0];
          return plusPoly(monomial(0,Math.log(logAbs ? Math.abs(t.a) : t.a)),monomial(0,t.p,1));
        }
        throw Error('expected a truncated sum of powers');
      }
      const right=expand(k.b);
      if (k.t==='+') return plusPoly(left,right);
      if (k.t==='-') return plusPoly(left,right,-1);
      if (k.t==='*') return timesPoly(left,right);
      if (k.t==='/') return timesPoly(left,powerPoly(right,-1));
      const exponent=nonzeroTerms(right);
      if (exponent.some(t=>t.p || t.l)) throw Error('series exponent depends on x');
      return powerPoly(left,exponent[0]?.a || 0,k.ratio);
    }
    return expand(tree);
  }

  function lowestPower(poly) { return Math.min(...nonzeroTerms(poly).map(t=>t.p)); }
  function coefficientSeries(text,env,about,depth,side=1) {
    const k=parseFormula(text,['x',...Object.keys(env)]);
    try { return {poly:polynomial(k,env,about,side), exact:true}; }
    catch {
      if (depth>320) throw Error('the requested analytic coefficient expansion exceeds the checker capacity');
      const coefficients=taylor(depth)(k,{...env,x:about}).v, poly=new Map();
      coefficients.forEach((a,p)=>addTerm(poly,p,0,a * side**p));
      return {poly,exact:false};
    }
  }
  function linearSeriesResidual(coefficients,poly,homogeneous,side=1) {
    const out=new Map();
    if (!homogeneous) for (const t of coefficients[0].poly.values()) addTerm(out,t.p,t.l,t.a);
    for (let d=0; d<coefficients.length-1; d++) {
      for (const u of coefficients[d+1].poly.values()) for (const v of poly.values()) addTerm(out,u.p+v.p,u.l+v.l,u.a*v.a*side**d);
      poly=derivativePoly(poly);
    }
    return out;
  }
  // At an ordinary point a nonlinear residual can instead be composed directly
  // in Taylor arithmetic, with each derivative supplied as a Taylor series.
  function nonlinearSeriesResidual(ode,poly,about,depth) {
    if (depth>320) throw Error('the requested nonlinear Taylor expansion exceeds the checker capacity');
    const env={...ode.constants,x:about}, markers=[], out=new Map(), evaluate=taylor(depth);
    for (let d=0; d<=ode.order; d++) {
      const marker='__jet'+d;
      const terms=nonzeroTerms(poly);
      if (terms.some(t=>!Number.isInteger(t.p) || t.p<0 || t.l)) throw Error('a nonlinear singular expansion cannot be certified');
      env[marker]=Array.from({length:depth+1},(_,i)=>poly.get(i+':0')?.a || 0);
      markers.push(marker);
      poly=derivativePoly(poly);
    }
    for (const [text,sign] of ode.residualExpressions()) {
      const tree=parseFormula(text,['x',...Object.keys(ode.constants),...markers]);
      evaluate(tree,env).v.forEach((a,p)=>addTerm(out,p,0,sign*a));
    }
    return out;
  }

  function checkSeries(ode,series,general,particular,names,vectors,evaluate,derivatives,out,stop) {
    const {about, through_power:N}=series, n=ode.order;
    if (!finite(about) || !Number.isSafeInteger(N) || N<6) return stop('The series needs a finite centre and an integer truncation degree of at least six');
    const zeros=Object.fromEntries(names.map(name=>[name,0]));
    const rows=[];
    for (const tree of [general,particular].filter(Boolean)) {
      const make=v=>polynomial(tree,{...ode.constants,...v},about), offset=make(zeros);
      rows.push({poly:offset,isolated:true});
      if (ode.linearCoefficients) for (const name of names) {
        const vector={...zeros,[name]:1}, basis=make(vector);
        rows.push({poly:plusPoly(basis,offset,-1),homogeneous:true,isolated:true});
        rows.push({poly:basis,tree,vector});
      }
      for (const vector of vectors) rows.push({poly:make(vector),tree,vector});
    }
    const roots=rows.map(row=>lowestPower(row.poly)).filter(finite);
    const depth=Math.ceil(N+2*n+Math.max(0,...roots.map(Math.abs))+2);
    const coefficients=ode.linearCoefficients?.map(s=>coefficientSeries(s,ode.constants,about,depth));
    const orders=coefficients?.slice(1).map(c=>lowestPower(c.poly));
    if (orders && !finite(orders[n])) return stop('The leading coefficient vanishes through the checking depth');
    const singular=orders && orders.some(order=>order<orders[n]);
    const shift=orders ? Math.min(...orders.map((p,d)=>p-d)) : -n;
    let through=Infinity, leading=false, exact=!!coefficients && coefficients.every(c=>c.exact);
    const locations=new Set();
    let leftCoefficients;
    for (const row of rows) {
      const terms=nonzeroTerms(row.poly);
      const r=singular && terms.length ? lowestPower(row.poly) : 0;
      if (!singular && terms.some(t=>t.l || t.p<0 || !Number.isInteger(t.p))) return stop('Expected ordinary integer powers at the expansion centre');
      if ((!singular || row.isolated) && terms.some(t=>t.p>N+r+1e-9)) return stop('The formula contains terms beyond the declared truncation');
      const residual=coefficients ? linearSeriesResidual(coefficients,row.poly,row.homogeneous) :
        nonlinearSeriesResidual(ode,row.poly,about,Math.max(0,N-n));
      const cutoff=N+r+1+shift;
      for (const t of residual.values()) {
        if (Math.abs(t.a)<=256*Number.EPSILON*t.scale) continue;
        exact=false;
        if (t.p<cutoff-1e-9) return stop('A series coefficient leaves a residual at power '+t.p,about,true);
        through=Math.min(through,Math.ceil(t.p-1e-9)-1);
      }
      if (!coefficients || coefficients.some(c=>!c.exact)) through=Math.min(through,Math.ceil(cutoff-1e-9)-1);
      if (!row.tree) continue;
      let sides=0;
      for (const sign of [1,-1]) {
        const probes=[.2,.1,.05].map(h=>{
          const x=about+sign*h, env={...ode.constants,...row.vector,x}, jet=derivatives(row.tree,env);
          if (!jet.every(finite)) return null;
          const {residual,scale}=ode.residualTerms(x,jet);
          if (!finite(residual) || !finite(scale)) return null;
          if (row.tree===general && out.wronskianAt===null && independent(names.map(c=>evaluate(general,env,c).c))) out.wronskianAt=x;
          if (row.tree===general) {
            const perturbed=jet.slice(); perturbed[n]+=1+Math.abs(jet[n]);
            const q=ode.residualTerms(x,perturbed);
            if (finite(q.residual) && Math.abs(q.residual-residual)>1e-8*Math.max(scale,q.scale)) leading=true;
          }
          return {x,size:Math.abs(residual),noise:128*Number.EPSILON*scale};
        });
        if (probes.every(v=>!v)) continue;
        if (probes.some(v=>!v)) return stop('The series is undefined at part of the halving sequence');
        sides++;
        for (const p of probes) locations.add(p.x);
        for (let i=1;i<probes.length;i++) {
          const a=probes[i-1], b=probes[i];
          if (b.size<=b.noise) continue;
          // Bound the double-precision uncertainty before rejecting an observed order.
          if (Math.log2((a.size+a.noise)/(b.size-b.noise)) < N+1-n+r-.3)
            return stop('The observed residual order falls below the series threshold',b.x);
        }
        if (sign<0 && coefficients) {
          // Negative-side probes established the real domain. Check coefficients on that
          // side too: |x-about| agrees with x-about on the right but reverses on the left.
          leftCoefficients ??= ode.linearCoefficients.map(s=>coefficientSeries(s,ode.constants,about,depth,-1));
          const left=polynomial(row.tree,{...ode.constants,...row.vector},about,-1);
          const leftCutoff=N+1+shift+(singular && nonzeroTerms(left).length ? lowestPower(left) : 0);
          for (const t of linearSeriesResidual(leftCoefficients,left,false,-1).values()) {
            if (Math.abs(t.a)<=256*Number.EPSILON*t.scale) continue;
            exact=false;
            if (t.p<leftCutoff-1e-9) return stop('A left-side series coefficient leaves a residual at power '+t.p,about,true);
            through=Math.min(through,Math.ceil(t.p-1e-9)-1);
          }
        }
      }
      if (!sides) return stop('The series is undefined on both sides of its centre');
    }
    if (out.wronskianAt===null || !leading) return stop('The series did not establish an independent family for the stated equation order');
    if (!exact && ode.conditions.some(c=>c.x!==about)) return stop('A finite expansion cannot certify boundary values away from its centre');
    out.samples=locations.size; out.choices=vectors.length+(coefficients ? names.length : 0);
    out.series={about,through_power:N,residualThrough:finite(through) ? through : N};
    return null;
  }

  function regularAtInitial(ode, particular, names, derivatives) {
    const data=ode.conditions, n=ode.order;
    if (!particular || constantDegree(particular,names) || !ode.singleHighest ||
        new Set(data.map(c=>c.x)).size!==1 || !names.every((_,d)=>data.some(c=>c.d===d))) return false;
    const x=data[0].x, jet=derivatives(particular,{...ode.constants,x});
    if (!jet.every(finite)) return false;
    const markers=jet.map((_,d)=>'__jet'+d);
    const env={...ode.constants,x,...Object.fromEntries(markers.map((v,d)=>[v,jet[d]]))}, differential=taylor(1);
    let leading=0, scale=0;
    for (const [text,sign] of ode.residualExpressions()) {
      const expr=parseFormula(text,['x',...Object.keys(ode.constants),...markers]);
      for (const variable of ['x',...markers]) {
        const term=differential(expr,env,variable), slope=term.c?.[0] ?? 0;
        if (!term.v.every(finite) || !finite(slope)) return false;
        if (variable===markers[n]) { leading+=sign*slope; scale+=Math.abs(slope); }
      }
    }
    return Math.abs(leading)>64*Number.EPSILON*scale;
  }

  // Older answers sometimes use C1 for a single equilibrium, then explicitly
  // bind C1 to its printed numeric value. A genuinely free C1 stays free.
  function initialCaseFormula(branch) {
    const formula=branch?.y_of_x, variable=/^C([1-9]\d*)$/.exec(formula || '');
    if (!variable) return formula;
    const printed=/^\s*y(?:\(x\))?\s*=\s*([+-]?\d+(?:\.\d+)?)\.?\s*$/.exec(branch.latex || '');
    if (!printed) return formula;
    const binding=/(?:^|[\s$(])C_?(?:\{(\d+)\}|(\d+))\s*=\s*([+-]?\d+(?:\.\d+)?)(?=\s*(?:\\\)|\$|[,;]|\.(?:\s|$)|$))/.exec(branch.explanation || '');
    return binding && (binding[1] || binding[2])===variable[1] && Number(binding[3])===Number(printed[1]) ? printed[1] : formula;
  }

  function verifyHigher(ode, solution, view) {
    const n = ode.order, evaluate = taylor(n), params = Object.keys(ode.constants);
    const names = Array.from({ length: n }, (_, i) => 'C' + (i+1));
    const out = { order: n, status: 'unverified', points: [], singular: [], problems: [], formulas: { C: null, y: null },
      samples: 0, choices: 0, wronskianAt: null, conditionsChecked: 0, why: '' };
    function stop(why, x, mismatch = false) {
      out.status = mismatch ? 'mismatch' : 'unverified';
      out.why = why + (x === undefined ? '.' : ' at x = ' + x + '.');
      if (x !== undefined) out.x = x;
      return out;
    }
    const series=solution?.general_solution?.series;
    if (!solution) return stop('There is no solution to check');
    try {
      const variables = ['x', ...names, ...params];
      const claim = solution.particular_solution?.how_many;
      const conditioned = solution.particular_solution?.y_of_x;
      const particular = conditioned ? parseFormula(conditioned, variables, formulaLimit(series)) : null;
      if (claim !== undefined && !['one','infinitely many','none'].includes(claim)) return stop('Unknown count for the conditioned solutions');
      if (solution.particular_solution && !ode.conditions.length) return stop('A conditioned solution was given without any typed conditions');
      if (claim === 'none' && conditioned !== null) return stop('A claim of no solution must have a null formula');
      if (ode.conditions.length && !particular && claim !== 'none') return stop('The particular solution needs an explicit formula');
      const factorial = [1];
      for (let i = 1; i <= n; i++) factorial.push(i * factorial[i-1]);
      function derivatives(tree, env) { return evaluate(tree, env).v.map((v, i) => v * factorial[i]); }
      const regularInitial=claim==='one' && regularAtInitial(ode,particular,names,derivatives);
      function keepCheckingFamily(problem) {
        if (!regularInitial || problem.status==='mismatch') return false;
        out.generalUnchecked ??= problem.why;
        out.why=''; delete out.x;
        return true;
      }
      function readCase(source,missing,limit) {
        if (!source) { stop(missing); return null; }
        try { return parseFormula(source,variables,limit); }
        catch (e) { stop('The formula could not be checked: '+e.message); return null; }
      }
      const formula=solution.general_solution?.y_of_x_and_C;
      const general=readCase(!regularInitial && solution.has_closed_form===false && series==null ? null:formula,
        'There is no explicit closed-form general solution to differentiate',formulaLimit(series));
      if (general) out.formulas.y=formula;
      else if (!keepCheckingFamily(out)) return out;
      const singularTrees=[], unreadableCases=[];
      for (const branch of solution.singular_solutions || []) {
        const tree=readCase(regularInitial ? initialCaseFormula(branch) : branch?.y_of_x,'A singular solution has no explicit formula to differentiate');
        unreadableCases.push(tree ? null : out.why);
        if (!tree && !keepCheckingFamily(out)) return out;
        singularTrees.push(tree);
      }
      // If the written answer explicitly splits on integration constants, each of
      // those cases needs a program formula. Parameter regimes of a linear ODE
      // are handled separately at the parameter values supplied to the checker.
      const displayedCases=/\\begin\{cases\}([\s\S]*?)\\end\{cases\}/.exec(solution.final_answer?.latex || '');
      if (!ode.linearCoefficients && displayedCases) {
        const caseRows=displayedCases[1].split(/\\\\(?:\[[^\]]*\])?/).filter(row=>/&[^&]*C_?\{?\d/.test(row));
        if (caseRows.length>Number(!!general)+singularTrees.filter(Boolean).length &&
            !keepCheckingFamily(stop('The written family lists more integration-constant cases than there are program formulas'))) return out;
      }
      const vectors = Array.from({ length: 4 }, (_, i) => Object.fromEntries(names.map((name, j) =>
        [name, Math.sin((i+1.25)*(j+1.7)) + (i-1.5)*0.23])));
      function checkValues(x, values, what, stats) {
        if (!values.every(finite)) return false;
        const { residual, scale } = ode.residualTerms(x, values);
        if (!finite(residual) || !finite(scale)) return false;
        if (stats) stats.maxResidual = Math.max(stats.maxResidual, Math.abs(residual));
        if (residual !== 0 && Math.abs(residual) >= 1e-8 * scale) {
          // Where tanh is flat its derivatives are the difference of two equal numbers, and the whole
          // residual is rounding: such a point says nothing, neither for the formula nor against it.
          const rounding = 64 * Number.EPSILON * Math.max(1, ...values.map(Math.abs));
          const reach = values.reduce((sum, v, i) => {
            const moved = ode.residualTerms(x, values.map((w, j) => j === i ? w + rounding : w)).residual;
            return finite(moved) ? sum + Math.abs(moved - residual) : sum;
          }, 0);
          if (Math.abs(residual) <= reach) return false;
          stop(what + ' leaves residual ' + Number(residual.toPrecision(6)), x, true);
          return false;
        }
        return true;
      }
      const candidates = new Set();
      const lo = view && finite(view.xmin) ? view.xmin : -5, hi = view && finite(view.xmax) ? view.xmax : 5;
      for (let i = 0; i < 64; i++) {
        const x = (i + 0.63) * 0.173;
        candidates.add(x); candidates.add(-x); candidates.add(lo + (hi-lo)*(i+0.41)/64);
        for (const c of ode.conditions) { candidates.add(c.x + x); candidates.add(c.x - x); }
      }
      // Each assignment is tested on its own real interval. One unusable assignment
      // must neither invalidate the other cases nor hide a residual at a finite point.
      const extraVectors=Array.from({length:24},(_,i)=>Object.fromEntries(names.map((name,j)=>{
        const group=i%4, sign=group===0 ? 1 : group===1 ? -1 : (j+group)%2 ? 1 : -1;
        return [name,sign*(.35+Math.floor(i/4)*.82+.17*j)];
      })));
      function checkCase(tree,label,primary=false) {
        const active=names.filter(name=>constantDegree(tree,[name])!==0);
        const assignments=active.length ? [...vectors,...extraVectors] : [{}];
        const tried=new Set(), stats={choices:0,samples:Infinity,maxResidual:0};
        let constrainsHighest=false;
        for (const vector of assignments) {
          const key=active.map(name=>vector[name]).join('|');
          if (tried.has(key)) continue;
          tried.add(key);
          let samples=0;
          for (const x of candidates) {
            const env={...ode.constants,...vector,x}, jet=derivatives(tree,env);
            if (!checkValues(x,jet,label,stats)) {
              if (out.status==='mismatch') return {problem:out};
              continue;
            }
            samples++;
            if (primary && out.wronskianAt===null && independent(names.map(c=>evaluate(tree,env,c).c))) out.wronskianAt=x;
            if (primary && !constrainsHighest) {
              for (const delta of [1.25,-.75]) {
                const other=jet.slice();
                other[n]+=delta*(1+Math.abs(jet[n]));
                const r=ode.residualTerms(x,other);
                if (finite(r.residual) && finite(r.scale) && Math.abs(r.residual)>1e-8*r.scale) { constrainsHighest=true; break; }
              }
            }
            if (samples>=12 && (!primary || out.wronskianAt!==null && constrainsHighest)) break;
          }
          if (samples>=12) {
            stats.choices++;
            stats.samples=Math.min(stats.samples,samples);
          }
          if (stats.choices>=4 && (!primary || out.wronskianAt!==null && constrainsHighest)) break;
        }
        if (stats.choices<(active.length ? 3 : 1)) return {problem:stop(label+' has too few usable constant assignments or real sample points')};
        if (primary) {
          if (out.wronskianAt===null) return {problem:stop('The Wronskian did not establish independence of all '+n+' constants')};
          if (!constrainsHighest) return {problem:stop('The equation did not constrain the highest derivative on the tested family')};
          out.choices=stats.choices; out.samples=stats.samples;
        }
        return stats;
      }
      let particularIsSeries=false;
      if (general) {
        let problem;
        try {
          if (series==null) problem=checkCase(general,'The general solution',true).problem;
          else {
            // A truncated particular can use the series test. An exact IVP
            // formula such as 1/(1-x) needs direct substitution instead.
            let seriesPart=particular;
            if (regularInitial) {
              seriesPart=null;
              if (constantDegree(general,names)<=1) {
                try { polynomial(particular,ode.constants,series.about); seriesPart=particular; }
                catch { /* the particular is not a finite expansion */ }
              }
            }
            problem=checkSeries(ode,series,general,seriesPart,names,vectors,evaluate,derivatives,out,stop);
            if (!problem && regularInitial && constantDegree(general,names)>1)
              problem=stop('The coefficients of the general series are not linear in the integration constants');
            particularIsSeries=!!seriesPart && !problem;
          }
        } catch (e) { problem=stop('The general formula could not be checked: '+e.message); }
        if (problem && !keepCheckingFamily(problem)) return out;
      }
      if (particular && !particularIsSeries && (series==null || regularInitial)) {
        const result=checkCase(particular,'The particular solution');
        if (result.problem) return result.problem;
        if (regularInitial) out.particularSamples=result.samples;
      }
      for (const [index,tree] of singularTrees.entries()) {
        if (!tree) { out.singular.push({index,verdict:'unknown',why:unreadableCases[index]}); continue; }
        const result=checkCase(tree,'Additional solution '+(index+1));
        if (result.problem) {
          out.singular.push({index,verdict:out.status==='mismatch' ? 'bad':'unknown',why:out.why});
          if (!keepCheckingFamily(result.problem)) return out;
          continue;
        }
        out.singular.push({index,verdict:'ok',...result});
      }
      // The number of solutions is counted by ranks, which needs a linear equation and a family linear in its
      // constants. Without that, one explicit solution without free constants is still checked by substitution
      // and against every condition, and nothing is said about how many there are. Left out: a linear boundary
      // problem, where the true answer can be a whole family, and an equation such as (y'')^2 = 4, whose
      // branches all meet the same data.
      const countable = general && !out.generalUnchecked && ode.linearCoefficients && constantDegree(general,names) <= 1 && !(particular && constantDegree(particular,names) > 1);
      if (ode.conditions.length && !countable) {
        const initial = new Set(ode.conditions.map(c => c.x)).size === 1 && new Set(ode.conditions.map(c => c.d)).size === n;
        if (!particular || constantDegree(particular,names) || claim !== undefined && claim !== 'one' ||
            !(ode.linearCoefficients ? initial : ode.singleHighest)) {
          return stop('A linear rank test cannot establish multiplicity for this equation or parameterization');
        }
      }
      for (const c of ode.conditions) {
        if (!particular) break;
        for (const vector of vectors) {
          const values = derivatives(particular, { ...ode.constants, ...vector, x: c.x }), actual = values[c.d];
          if (!finite(actual)) return stop('The particular solution is undefined at a typed condition', c.x);
          if (Math.abs(actual-c.value) > 1e-8*Math.max(1, Math.abs(actual), Math.abs(c.value))) {
            return stop('The particular solution fails the condition on derivative ' + c.d, c.x, true);
          }
          // At a regular endpoint, a contradictory ODE value also counts.
          checkValues(c.x, values, 'The particular solution');
          if (out.status === 'mismatch') return out;
        }
        out.conditionsChecked++;
      }
      if (claim==='one' && singularTrees.length && particular) {
        const branches=[series && regularInitial ? null : general,...singularTrees];
        const numericSeeds=[0,1,-1,.5,-.5,...ode.conditions.map(c=>c.value)];
        const seeds=numericSeeds.map(v=>Object.fromEntries(names.map(c=>[c,v])));
        for (const c of names) for (const value of [1,-1]) seeds.push({...seeds[0],[c]:value});
        seeds.push(...vectors,...extraVectors);
        const matches=[];
        for (const [i,tree] of branches.entries()) {
          if (!tree) continue;
          const affine=constantDegree(tree,names)<=1;
          const ranks=affine && boundaryRanks(ode,tree,names,factorial);
          if (ranks && ranks.count==='none') continue;
          const witness=caseWitness(tree,ode,names,factorial,seeds);
          // A failed local search cannot decide a nonlinear boundary-value problem.
          if (!witness) {
            if ((affine || !regularInitial) && !keepCheckingFamily(stop('Could not decide which case meets the conditions'))) return out;
            continue;
          }
          matches.push({i,tree,witness});
          if (matches.length>1 && !regularInitial) return stop('More than one listed case meets the typed conditions');
          if (!regularInitial && (!ranks || ranks.rank<names.filter(c=>constantDegree(tree,[c])!==0).length)) {
            return stop('The conditions do not determine one solution in the matching case');
          }
        }
        if (!matches.length && !keepCheckingFamily(stop('No listed case could be matched to the typed conditions'))) return out;
        const x0=ode.conditions[0].x;
        const comparison=regularInitial ? [...candidates].sort((a,b)=>Math.abs(a-x0)-Math.abs(b-x0)) : candidates;
        for (const {tree,witness} of matches) {
          let points=0;
          for (const x of comparison) {
            const found=derivatives(tree,{...witness,x}), stated=derivatives(particular,{...ode.constants,x});
            if (![...found,...stated].every(finite)) continue;
            if (found.some((v,j)=>Math.abs(v-stated[j])>1e-8*Math.max(1,Math.abs(v),Math.abs(stated[j])))) {
              return stop('The matching case disagrees with the stated particular solution',x,true);
            }
            if (++points>=12) break;
          }
          if (points<12) return stop('Too few real points to compare the matching case and particular solution');
        }
        if (matches.length===1) {
          const i=matches[0].i;
          out.conditionCase=i;
          out.conditionReason=(i===0 ? 'The general formula' : 'Additional case '+i)+' matches all the typed conditions.';
        } else if (matches.length>1) {
          out.conditionReason='All '+matches.length+' matching formulas agree with the solution of the typed conditions.';
        }
      }
      if (ode.conditions.length && countable) {
        const ranks = boundaryRanks(ode,general,names,factorial);
        if (!ranks) return stop('The boundary system is undefined or too close to singular to classify');
        out.conditionRank = ranks.rank; out.augmentedRank = ranks.augmented; out.howMany = ranks.count;
        if (claim !== undefined && claim !== ranks.count || particular && ranks.count === 'none') {
          return stop('The stated multiplicity disagrees with the ranks of the boundary system', undefined, true);
        }
        if (particular) {
          const dimension = dimensionAt(particular,{...ode.constants,...vectors[0],x:out.wronskianAt},names,evaluate);
          if (dimension === null) return stop('The number of independent free constants in the conditioned formula is uncertain');
          if (dimension !== n-ranks.rank) return stop('The conditioned formula has the wrong number of independent free constants', undefined, true);
        }
        out.conditionsChecked = ode.conditions.length;
        const free=n-ranks.rank;
        out.conditionReason = ranks.count === 'none' ? 'The boundary equations are inconsistent (coefficient rank ' + ranks.rank +
          ', augmented rank ' + ranks.augmented + ').' : 'The boundary equations have rank ' + ranks.rank + ' and leave ' + free +
          (free === 1 ? ' free constant.' : ' free constants.');
      }
      if (out.generalUnchecked) {
        if (!(out.particularSamples>=12)) return stop('Too few real points to verify the particular solution independently');
        out.samples=out.particularSamples; out.choices=1;
        delete out.series;
      }
      if (regularInitial) out.howMany='one';
      out.status = 'verified';
      return out;
    } catch (e) { return stop('The formula could not be checked: ' + e.message); }
  }

  /* ---------- Runge-Kutta 4, stopping before trouble ---------- */
  // Returns the points reached, the start included. Stops at a non-finite slope, at |y| > 1e6,
  // and where one step changes y by more than a quarter of its size: near a blow-up or a
  // vertical tangent RK4 itself is not to be trusted, and neither is a verdict taken there.
  function march(f, x0, y0, h, steps) {
    var pts = [[x0, y0]], x = x0, y = y0;
    for (var i = 0; i < steps; i++) {
      var k1 = f(x, y), k2 = f(x + h / 2, y + h / 2 * k1), k3 = f(x + h / 2, y + h / 2 * k2), k4 = f(x + h, y + h * k3);
      var yn = y + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
      if (!finite(k1) || !finite(k2) || !finite(k3) || !finite(k4) || !finite(yn)) break;
      if (Math.abs(yn) > 1e6 || Math.abs(yn - y) > 0.25 * (1 + Math.abs(y))) break;
      x = x0 + (i + 1) * h; y = yn;
      pts.push([x, y]);
    }
    return pts;
  }
  // 100 steps each way from the point: 2 units at the usual step. Where the solution changes
  // too fast for that step to be reliable, a finer one is used, over half a unit or a tenth of
  // one (y' = 41y grows by e^41 in one unit).
  var STEP_SIZES = [0.02, 0.005, 0.001], STEPS = 100;

  // How far the numeric solution itself can be trusted: the stretch on which the run with
  // step h and the run with step h/2 agree. Where the equation has a singular coefficient
  // (tan x at pi/2, say) the two part company, and no verdict is taken from there on.
  function trusted(coarse, fine) {
    var n = 0;
    for (var k = 1; k < coarse.length && 2 * k < fine.length; k++) {
      if (Math.abs(coarse[k][1] - fine[2 * k][1]) > 1e-6 * (1 + Math.abs(fine[2 * k][1]))) break;
      n = k;
    }
    return n;
  }

  // A formula may be right and still change its constant on the way: arctan(y/x) jumps by pi
  // where the curve crosses x = 0, and at x = 0 itself it is not defined. The numeric curve is
  // held against the formula only up to such a place. A jump is told from a formula that is
  // wrong by two things: up to there the distance is nothing, and it is as large with the step
  // h/2 as with the step h. What grows, however fast, is smaller after a smaller step.
  function firstBreak(run, dev, n) {
    for (var i = 1, most = 0; i <= n; i++) {
      var d = dev(run[i][0], run[i][1]);
      if (!finite(d)) return { at: i, size: NaN };
      if (d > 1e-4 && d > 100 * Math.max(most, 1e-9)) return { at: i, size: d };
      if (d > 1e-4) return null;
      if (d > most) most = d;
    }
    return null;
  }
  // The number of steps (of size h) up to the first such place, or all n of them. The step just
  // before it is left out too: on the jump itself the formula is steep without end, and a distance
  // measured by its slope comes out small there, but not nothing.
  function untilBreak(coarse, fine, dev, n) {
    var a = firstBreak(coarse, dev, n), b = firstBreak(fine, dev, 2 * n), gap = function (k) { return k && !finite(k.size); };
    if (!a && !b) return n;
    var sameJump = a && b && Math.abs(2 * a.at - b.at) <= 2 && b.size >= 0.75 * a.size && a.size >= 0.75 * b.size;
    if (!sameJump && !gap(a) && !gap(b)) return n;
    return Math.max(0, Math.min(sameJump || gap(a) ? a.at - 2 : n, sameJump || gap(b) ? Math.floor((b.at - 2) / 2) : n));
  }

  // dev(x, y) -> a non-negative number that is 0 on the curve the formula predicts.
  function curveCheck(f, x0, y0, dev) {
    var out = null;
    for (var s = 0; s < STEP_SIZES.length; s++) {
      out = curveCheckAt(f, x0, y0, dev, STEP_SIZES[s]);
      if (out.steps >= 30) break;
    }
    return out;
  }
  function curveCheckAt(f, x0, y0, dev, H) {
    var runs = [[1, 0, 0], [-1, 0, 0]];
    runs.forEach(function (r) {
      r[1] = march(f, x0, y0, r[0] * H, STEPS);
      r[2] = march(f, x0, y0, r[0] * H / 2, 2 * (r[1].length - 1));
      r[3] = trusted(r[1], r[2]);
      r[4] = untilBreak(r[1], r[2], dev, r[3]);
    });
    var whole = runs[0][3] + runs[1][3], nf = runs[0][3] = runs[0][4], nb = runs[1][3] = runs[1][4];
    var out = { h: H, from: x0 - nb * H, to: x0 + nf * H, steps: nf + nb, errCoarse: null, errFine: null, ratio: null, verdict: 'unclear', why: '' };
    if (nf + nb < 30) { out.why = whole < 30 ? 'the numeric solution is reliable on too short a stretch here' : 'the formula is defined on too short a stretch of the curve here'; return out; }
    function worst(which, mult) {
      var w = 0;
      for (var r = 0; r < 2; r++) {
        for (var i = 1; i <= mult * runs[r][3]; i++) {
          var d = dev(runs[r][which][i][0], runs[r][which][i][1]);
          if (!finite(d)) return NaN;
          if (d > w) w = d;
        }
      }
      return w;
    }
    var c = worst(1, 1), d = worst(2, 2);
    if (!finite(c) || !finite(d)) { out.why = 'the formula is not defined along the curve'; return out; }
    out.errCoarse = c; out.errFine = d;
    // One point of the numeric curve well away from the start, for a second look at the slope.
    var far = nf >= nb ? 0 : 1, at = Math.round(0.6 * runs[far][3]);
    if (at >= 5) out.sample = runs[far][2][2 * at].slice();
    out.ratio = d > 0 ? c / d : Infinity;
    if (d <= 1e-7 || (out.ratio >= 6 && d <= 1e-3)) out.verdict = 'ok';
    else if (out.ratio < 1.5 && d > 1e-6) { out.verdict = 'bad'; out.why = 'the deviation does not shrink when the step is halved'; }
    else out.why = 'the numeric solution does not converge cleanly here';
    return out;
  }

  // The constant of the curve through (x0, y0) for y = g(x, C): secant from several starts.
  function fitC(g, x0, y0) {
    var seeds = [[0, 1], [1, 2], [-1, 1], [0.1, 0.5], [5, 10], [-10, -5], [0.01, 100]];
    var tol = 1e-9 * (1 + Math.abs(y0));
    for (var s = 0; s < seeds.length; s++) {
      var a = seeds[s][0], b = seeds[s][1], fa = g(x0, a) - y0, fb = g(x0, b) - y0;
      for (var it = 0; it < 60 && finite(fa) && finite(fb); it++) {
        if (Math.abs(fb) <= tol) return b;
        if (fb === fa) break;
        var c = b - fb * (b - a) / (fb - fa);
        a = b; fa = fb; b = c; fb = g(x0, b) - y0;
      }
      if (finite(fb) && Math.abs(fb) <= tol) return b;
    }
    return null;
  }

  function partial(fn, x, y, which) {
    var d = 1e-6 * (1 + Math.abs(which === 'x' ? x : y));
    return which === 'x' ? (fn(x + d, y) - fn(x - d, y)) / (2 * d) : (fn(x, y + d) - fn(x, y - d)) / (2 * d);
  }
  function gradient(fn, x, y) {
    var px = partial(fn, x, y, 'x'), py = partial(fn, x, y, 'y');
    return [px, py, Math.sqrt(px * px + py * py)];
  }
  // A formula that is flat where it is asked - "0", or abs(y)/y - singles out no curve at all:
  // every point satisfies it, so agreeing with it proves nothing. The gradient is compared
  // with the noise of taking differences, so the test does not depend on the formula's size.
  function flat(value, grad) { return !finite(grad) || !(grad > 1e-7 * Math.abs(value)); }

  // How far (x, y) lies from the curve phi = C, to first order: |phi - C| / |grad phi|,
  // relative to the size of y. Measured this way a formula multiplied by a millionth is no
  // closer to its curve than before.
  function distance(phi, C) {
    return function (x, y) {
      var v = phi(x, y), g = gradient(phi, x, y);
      if (!finite(v) || flat(v, g[2])) return NaN;
      return Math.abs(v - C) / (g[2] * (1 + Math.abs(y)));
    };
  }

  function compare(x, y, ms, fs) {
    if (!finite(ms) || !finite(fs)) return null;
    return { x: x, y: y, formula: ms, equation: fs, diff: Math.abs(ms - fs), ok: Math.abs(ms - fs) <= 1e-5 * (1 + Math.abs(ms) + Math.abs(fs)) };
  }
  // The slope the formula gives at a point against the slope the equation gives there.
  // For phi(x, y) = C it is -phi_x / phi_y, at any point of the plane.
  function slopeOfImplicit(phi, f, x, y) {
    var g = gradient(phi, x, y);
    if (!finite(g[0]) || !finite(g[1]) || !(Math.abs(g[1]) > 1e-12 * (1 + Math.abs(g[0])))) return null;
    return compare(x, y, -g[0] / g[1], f(x, y));
  }
  // For y = g(x) it is g'(x), against the equation at the formula's own point (x, g(x)).
  function slopeOfExplicit(gx, f, x) {
    var d = 1e-6 * (1 + Math.abs(x)), y = gx(x);
    if (!finite(y)) return null;
    return compare(x, y, (gx(x + d) - gx(x - d)) / (2 * d), f(x, y));
  }

  /* ---------- equations with several slopes at one point ----------
     (y')^2 + x y' - y = 0 allows two slopes at most points, so two solutions pass through each of
     them. A numeric curve follows one, and the formula may well give the other: 2026-12-28 the
     right solution y = Cx + C^2 was called wrong for that. So here the formula itself is put into
     the equation, along a stretch of its own curve. */
  function near(ode, x, y, m) {            // the slope of the equation that lies nearest to m
    for (var i = 0; i < 25; i++) {
      var f = ode.residual(x, y, m), d = 1e-6 * (1 + Math.abs(m)), df = (ode.residual(x, y, m + d) - ode.residual(x, y, m - d)) / (2 * d);
      if (!finite(f) || !finite(df)) return NaN;
      if (Math.abs(f) < 1e-12 || Math.abs(df) < 1e-12) break;
      m -= f / df;
    }
    return m;
  }
  function putIn(ode, places) {            // places: [[x, y, slope of the formula], ...]
    var worst = 0, n = 0, from = Infinity, to = -Infinity, sample = null;
    places.forEach(function (p) {
      var r = finite(p[1]) && finite(p[2]) ? ode.residual(p[0], p[1], p[2]) : NaN;
      if (!finite(r)) return;
      n++; from = Math.min(from, p[0]); to = Math.max(to, p[0]); sample = p;
      worst = Math.max(worst, Math.abs(r) / (1 + p[2] * p[2] + Math.abs(p[1])));
    });
    var out = { h: null, from: from, to: to, steps: n, errCoarse: null, errFine: n ? worst : null, ratio: null, verdict: 'unclear', why: '', sample: sample };
    if (n < 6) out.why = 'the formula is defined at too few places here';
    else if (worst <= 1e-6) out.verdict = 'ok';
    else if (worst > 1e-4) { out.verdict = 'bad'; out.why = 'put into the equation, the formula does not satisfy it'; }
    else out.why = 'put into the equation, the formula leaves a small remainder';
    return out;
  }
  function alongFormula(ode, gx, x0) {
    var places = [];
    for (var k = -10; k <= 10; k++) {
      var x = x0 + 0.1 * k, d = 1e-5 * (1 + Math.abs(x));
      places.push([x, gx(x), (gx(x + d) - gx(x - d)) / (2 * d)]);
    }
    return putIn(ode, places);
  }
  function aroundPoint(ode, phi, x0, y0) {
    var places = [];
    for (var i = -2; i <= 2; i++) for (var j = -2; j <= 2; j++) {
      var x = x0 + 0.05 * i, y = y0 + 0.05 * j, g = gradient(phi, x, y);
      places.push([x, y, Math.abs(g[1]) > 1e-9 * (1 + Math.abs(g[0])) ? -g[0] / g[1] : NaN]);
    }
    return putIn(ode, places);
  }

  /* ---------- the whole check ----------
     ode:      { slope(x, y) -> y',  residual(x, y, m) -> 0 when y' = m satisfies the equation,
                 several: true when the equation allows more than one slope at a point,
                 constants: { a: 2 } -> the values of the other letters, if there are any }
     solution: { general_solution: { C_of_x_and_y, y_of_x_and_C }, singular_solutions: [{ y_of_x }] }
     points:   [[x0, y0], ...]     view: { xmin, xmax } for the singular solutions            */
  function verify(ode, solution, points, view) {
    if (ode && ode.order > 1) return verifyHigher(ode, solution, view);
    var out = { status: 'unverified', points: [], singular: [], problems: [], formulas: { C: null, y: null } };
    // An exact definite integral can be checked even when no elementary
    // closed form exists. Keep that distinction in the stored answer.
    var gs = (solution && (solution.has_closed_form===false && solution.quadrature_solution || solution.general_solution)) || {};
    var phi = null, g = null, constants = (ode && ode.constants) || {}, letters = Object.keys(constants);
    function env(o) { for (var i = 0; i < letters.length; i++) o[letters[i]] = constants[letters[i]]; return o; }
    if (typeof gs.C_of_x_and_y === 'string') {
      try { var p = compile(gs.C_of_x_and_y, ['x', 'y'].concat(letters)); phi = function (x, y) { return p(env({ x: x, y: y })); }; }
      catch (e) { out.problems.push('The formula solved for C could not be read: ' + e.message); }
    }
    if (typeof gs.y_of_x_and_C === 'string') {
      try { var q = compile(gs.y_of_x_and_C, ['x', 'C'].concat(letters)); g = function (x, C) { return q(env({ x: x, C: C })); }; }
      catch (e) { out.problems.push('The formula solved for y could not be read: ' + e.message); }
    }

    // What was really tested - the page shows it, so it can be held against the written answer.
    out.formulas = { C: phi ? gs.C_of_x_and_y : null, y: g ? gs.y_of_x_and_C : null };

    var sing = [];
    (solution && Array.isArray(solution.singular_solutions) ? solution.singular_solutions : []).forEach(function (s, i) {
      var rec = { index: i, maxResidual: null, samples: 0, verdict: 'unclear', why: '' }, fn = null;
      if (s && typeof s.y_of_x === 'string') {
        try { var c = compile(s.y_of_x, ['x'].concat(letters)); fn = function (x) { return c(env({ x: x })); }; }
        catch (e) { rec.why = 'could not be read: ' + e.message; }
      } else rec.why = 'no formula to check';
      if (fn) {
        var a = view && finite(view.xmin) ? view.xmin : -5, b = view && finite(view.xmax) ? view.xmax : 5, worst = 0;
        for (var k = 0; k <= 60; k++) {
          var x = a + (b - a) * (k + 0.37) / 61, d = 1e-5 * (1 + Math.abs(x));
          var y = fn(x), m = (fn(x + d) - fn(x - d)) / (2 * d);
          if (!finite(y) || !finite(m)) continue;
          var r = ode.residual(x, y, m);
          if (!finite(r)) continue;
          r = Math.abs(r) / (1 + Math.abs(m) + Math.abs(y));
          if (r > worst) worst = r;
          rec.samples++;
        }
        rec.maxResidual = rec.samples ? worst : null;
        if (rec.samples < 10) rec.why = 'it is defined at too few of the checked points';
        else if (worst <= 1e-6) rec.verdict = 'ok';
        else { rec.verdict = 'bad'; rec.why = 'it does not satisfy the equation'; }
      }
      sing.push({ rec: rec, fn: fn });
      out.singular.push(rec);
    });

    function severalSlopes(rec, x0, y0) {
      function sloped(x, y, m) { return compare(x, y, m, near(ode, x, y, m)); }
      if (g) {
        var C = phi ? phi(x0, y0) : NaN;
        if (!(finite(C) && Math.abs(g(x0, C) - y0) <= 1e-7 * (1 + Math.abs(y0)))) C = fitC(g, x0, y0);
        if (C === null) rec.why = 'no value of C puts this point on y(x)';
        else {
          rec.C = C;
          rec.explicit = alongFormula(ode, function (x) { return g(x, C); }, x0);
          var d = 1e-5 * (1 + Math.abs(x0)), s = rec.explicit.sample;
          rec.slope = sloped(x0, y0, (g(x0 + d, C) - g(x0 - d, C)) / (2 * d));
          if (s) rec.slopeAlong = sloped(s[0], s[1], s[2]);
        }
      }
      if (phi && finite(phi(x0, y0))) {
        if (rec.C === null) rec.C = phi(x0, y0);
        rec.implicit = aroundPoint(ode, phi, x0, y0);
        var gr = gradient(phi, x0, y0);
        if (!rec.slope && Math.abs(gr[1]) > 1e-9 * (1 + Math.abs(gr[0]))) rec.slope = sloped(x0, y0, -gr[0] / gr[1]);
      }
      var both = [rec.explicit, rec.implicit].filter(Boolean);
      var bad = both.filter(function (c) { return c.verdict === 'bad'; })[0], good = both.some(function (c) { return c.verdict === 'ok'; });
      if (bad) { rec.verdict = 'bad'; rec.why = bad.why; }
      else if (good) rec.verdict = 'ok';
      else if (both.length) rec.why = both[0].why;
      else {
        for (var j = 0; j < sing.length; j++) {
          if (!sing[j].fn || sing[j].rec.verdict !== 'ok' || !(Math.abs(sing[j].fn(x0) - y0) <= 1e-9 * (1 + Math.abs(y0)))) continue;
          rec.onSingular = j; rec.verdict = 'ok'; rec.why = 'this point lies on the singular solution';
          return;
        }
        if (!rec.why) rec.why = phi || g ? 'the general solution is not defined at this point' : 'no formula to check';
      }
    }

    (points || []).forEach(function (pt) {
      var x0 = pt[0], y0 = pt[1];
      var rec = { x0: x0, y0: y0, C: null, onSingular: null, slope: null, slopeAlong: null, implicit: null, explicit: null, verdict: 'unclear', why: '' };
      out.points.push(rec);
      if (!finite(x0) || !finite(y0)) { rec.why = 'not a number'; return; }
      if (ode.several) { severalSlopes(rec, x0, y0); return; }
      if (!finite(ode.slope(x0, y0))) { rec.why = 'the equation is not defined at this point'; return; }

      var C = phi ? phi(x0, y0) : null;
      if (phi && !finite(C)) {
        for (var i = 0; i < sing.length; i++) {
          if (sing[i].fn && Math.abs(sing[i].fn(x0) - y0) <= 1e-9 * (1 + Math.abs(y0))) { rec.onSingular = i; break; }
        }
        rec.why = rec.onSingular !== null ? 'this point lies on the singular solution' : 'the general solution is not defined at this point';
        if (rec.onSingular !== null) rec.verdict = sing[rec.onSingular].rec.verdict === 'ok' ? 'ok' : 'unclear';
        return;
      }

      var undecided = function (why) { return { verdict: 'unclear', why: why, h: null, from: null, to: null, steps: 0, errCoarse: null, errFine: null, ratio: null }; };
      if (phi) {
        rec.C = C;
        rec.slope = slopeOfImplicit(phi, ode.slope, x0, y0);
        var g0 = gradient(phi, x0, y0)[2];
        if (!finite(g0)) rec.implicit = undecided('the form solved for C cannot be differentiated at this point');
        else if (flat(C, g0)) rec.implicit = undecided('the form solved for C is flat here: it singles out no curve');
        else {
          rec.implicit = curveCheck(ode.slope, x0, y0, distance(phi, C));
          if (rec.implicit.sample) rec.slopeAlong = slopeOfImplicit(phi, ode.slope, rec.implicit.sample[0], rec.implicit.sample[1]);
        }
      }
      if (g) {
        var Cg = (phi && finite(g(x0, C)) && Math.abs(g(x0, C) - y0) <= 1e-7 * (1 + Math.abs(y0))) ? C : fitC(g, x0, y0);
        if (Cg === null) rec.explicit = undecided('no value of C puts this point on y(x)');
        else {
          if (rec.C === null) rec.C = Cg;
          var gx = function (x) { return g(x, Cg); };
          rec.explicit = curveCheck(ode.slope, x0, y0, function (x, y) { return Math.abs(gx(x) - y) / (1 + Math.abs(y)); });
          if (!rec.slope) rec.slope = slopeOfExplicit(gx, ode.slope, x0);
          if (!rec.slopeAlong && rec.explicit.sample) rec.slopeAlong = slopeOfExplicit(gx, ode.slope, rec.explicit.sample[0]);
        }
      }
      if (!rec.implicit && !rec.explicit) { rec.why = 'no formula to check'; return; }
      var iv = rec.implicit ? rec.implicit.verdict : null, ev = rec.explicit ? rec.explicit.verdict : null;
      if (iv === 'bad') { rec.verdict = 'bad'; rec.why = rec.implicit.why; }
      else if (iv === 'ok') {
        // y(x) often covers one branch only, so where it has nothing to say the form solved
        // for C decides. Where it speaks against the numeric curve, nothing is called right.
        if (ev === 'bad') { rec.verdict = 'unclear'; rec.why = 'the form solved for C follows the numeric curve, the form solved for y does not'; }
        else rec.verdict = 'ok';
      }
      else if (ev) { rec.verdict = ev; rec.why = rec.explicit.why; }
      else { rec.verdict = 'unclear'; rec.why = rec.implicit.why; }
      // A formula that is constant along the numeric curve has the equation's slope on it. If
      // the two disagree, one of the checks went wrong, and the point is not called right.
      if (rec.verdict === 'ok' && [rec.slope, rec.slopeAlong].some(function (s) { return s && !s.ok; })) {
        rec.verdict = 'unclear'; rec.why = 'the curve agrees but the slope does not: the two checks contradict each other';
      }
      // Where uniqueness fails, two solutions pass through one point and the numeric curve can
      // follow only one of them. If it follows a singular solution that was found right above,
      // it says nothing against the general solution. (y' = sqrt|y| at (1, 0), found with the
      // first real solution of 2026-12-28.)
      if (rec.verdict !== 'ok') {
        for (var j = 0; j < sing.length; j++) {
          var s = sing[j];
          if (!s.fn || s.rec.verdict !== 'ok' || !(Math.abs(s.fn(x0) - y0) <= 1e-9 * (1 + Math.abs(y0)))) continue;
          var follows = curveCheck(ode.slope, x0, y0, function (x, y) { return Math.abs(s.fn(x) - y) / (1 + Math.abs(y)); });
          if (follows.verdict !== 'ok') continue;
          rec.onSingular = j; rec.verdict = 'ok'; rec.why = 'this point lies on the singular solution';
          rec.C = rec.slope = rec.slopeAlong = rec.implicit = rec.explicit = null;
          break;
        }
      }
    });

    // A point on a singular solution does not test the general formula: if no other point
    // tested it, the solution is not called verified.
    var ok = 0, bad = 0;
    out.points.forEach(function (r) {
      if (r.verdict === 'bad') bad++;
      else if (r.verdict === 'ok' && r.onSingular === null) ok++;
    });
    out.singular.forEach(function (r) { if (r.verdict === 'bad') bad++; });
    out.status = bad ? (ok ? 'partly' : 'mismatch') : ok ? 'verified' : 'unverified';
    return out;
  }

  // Points to test at beside those of the student, which can lie where the equation is not
  // defined (x = 0 in y/x). The server uses the same ones (api/_check.js).
  var MORE_POINTS = [[0.4, 1.3], [1.2, -0.8], [-0.9, 0.6], [1.7, 2.1], [-1.6, -1.4]];
  var OTHER_POINTS = [[0.3, 0.4], [0.6, 0.2], [1.4, 0.7], [2.3, 0.5], [2.6, 3.1], [-0.4, 0.3], [0.5, -0.35], [3.4, 1.2]];

  root.DFCheck = { compile: compile, verify: verify, march: march, curveCheck: curveCheck, fitC: fitC, formulaLimit, MORE_POINTS: MORE_POINTS, OTHER_POINTS: OTHER_POINTS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
