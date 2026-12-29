// node test/page.test.mjs [folder for screenshots]
// Opens the real page in a windowless browser, answers the API calls with a fixture, presses
// the gold button with a real click, and reports what the student would see: the wait, the
// solution in its coloured boxes, and the verdict of the numeric check made on the device.
//
// The API is not called: its two requests are intercepted. Nothing opens on the screen.
// Needs puppeteer and Edge on this computer (set PUPPETEER_DIR / BROWSER_EXE to point elsewhere).
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_DIR || 'D:/Dropbox/1PIPELINES1/FLUTTER_DIRECTION_FIELD_PHONE_APP/FLUTTER_1/DIRECTION_FIELD_MOB/node_modules/puppeteer');
const EXE = process.env.BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.resolve(process.argv[2] || path.join(ROOT, 'test', 'shots'));
mkdirSync(SHOTS, { recursive: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };
const server = createServer((req, res) => {
  if (req.url === '/seed') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html>'); return;
  }
  const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

let failed = 0;
const expect = (name, got, want) => {
  const ok = typeof want === 'function' ? want(got) : got === want;
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--window-size=1500,1000'], defaultViewport: { width: 1500, height: 1000 } });

// A page with the API answered from a fixture. answer(calls) may return a whole response to
// stand in for the usual one.
async function openPage({ fixture, pollsBeforeDone = 2, viewport, theme, answer, offer = { access: 'free', price: '' }, query = '', app = false, kept = {}, context, catalog }) {
  // A context of its own: nothing that is kept on the device is shared between the cases.
  const page = await (context || await browser.createBrowserContext()).newPage();
  if (viewport) await page.setViewport(viewport);
  const errors = [];
  // MathQuill needs jQuery, which the page never loaded: its error is as old as the page and
  // the page falls back to the plain field. Only errors from anywhere else count here.
  page.on('pageerror', (e) => { if (!/mathquill/.test(String(e.stack))) errors.push(e.message); });
  const calls = { post: 0, get: 0, body: null, log: [], names: [], beacons: 0 };
  // The phone app puts this object into the page.
  if (app) await page.evaluateOnNewDocument(() => { window.news = []; window.DFApp = { postMessage: (m) => window.news.push(m) }; });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (catalog && url === base+'/exercises.json') return req.respond({status:200,contentType:'application/json',body:JSON.stringify(catalog)});
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Direction-Field-App', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    if (url.startsWith('https://direction-field.vercel.app/api/')) {
      if (req.method() === 'OPTIONS') return req.respond({ status: 200, headers: cors });
      const json = (status, body) => req.respond({ status, headers: cors, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
      if (!/[?&]id=/.test(url)) calls.names.push(req.headers()['x-direction-field-app'] || '');
      if (url.endsWith('?info=1')) return offer ? json(200, offer) : req.abort();
      if (req.method() === 'POST') { calls.post++; calls.body = JSON.parse(req.postData()); calls.log.push([url.split('/api/')[1], calls.body]); } else calls.get++;
      const special = answer && answer(req.method(), calls, url);
      if (special?.abort) return req.abort('internetdisconnected');
      if (special) return json(special.status, special.body);
      if (req.method() === 'POST') return json(202, { id: 'resp_test_1', status: 'working', model: 'TEST', effort: 'none' });
      return json(200, calls.get > pollsBeforeDone ? readFileSync(path.join(ROOT, 'test', fixture), 'utf8') : { status: 'working' });
    }
    if (url.includes('beacon.js')) { calls.beacons++; return req.abort(); }      // the visit counter must not count tests
    return req.continue();
  });
  // Every case starts with nothing kept on the device from the case before it.
  // Seed same-origin storage without starting a public-page visit or a tour.
  if (!context) {
    await page.goto(base + '/seed', { waitUntil: 'domcontentloaded' });
    await page.evaluate((k) => { localStorage.clear(); for (const name in k) localStorage.setItem(name, JSON.stringify(k[name])); }, kept);
  }
  Object.assign(calls, { names: [], beacons: 0 });
  await page.goto(base + '/index.html' + query, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => window.katex && window.DFCheck, { timeout: 20000 });
  if (theme === 'light') await page.click('#themeToggle');
  return { page, calls, errors };
}
async function type(page, equation) {
  await page.evaluate((eq) => {
    const el = document.getElementById('plain') || document.getElementById('inputRaw');
    el.value = eq;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, equation);
  await sleep(300);
}
const read = (page) => page.evaluate(() => {
  const box = document.getElementById('solutionBox');
  const text = (sel) => [...box.querySelectorAll(sel)].map((n) => n.innerText.trim());
  const verdict = box.querySelector('.sol-verdict');
  return {
    open: document.getElementById('solutionPanel').classList.contains('open'),
    text: box.innerText,
    verdict: verdict ? verdict.innerText : '', verdictClass: verdict ? verdict.className : '',
    labels: text('.sol-label'), katex: box.querySelectorAll('.katex').length, katexErrors: box.querySelectorAll('.katex-error').length,
    tables: [...box.querySelectorAll('table.sol-table')].map((t) => [...t.rows].map((r) => [...r.cells].map((c) => c.innerText))),
    background: getComputedStyle(box).backgroundColor, font: getComputedStyle(box).fontFamily,
    boxColours: [...box.querySelectorAll('.sol-box')].map((b) => getComputedStyle(b).borderLeftColor + ' ' + getComputedStyle(b).backgroundColor),
    tested: (box.querySelector('.sol-code') || {}).innerText || '',
    foot: (box.querySelector('.sol-foot') || {}).innerText, scripts: box.querySelectorAll('script').length,
    buttonLabel: document.getElementById('fullSolutionLabel').textContent,
    height: box.scrollHeight, widest: Math.max(...[...box.querySelectorAll('.sol-scroll')].map((w) => w.scrollWidth - w.clientWidth), 0),
  };
});
async function shot(page, name, width) {
  const seen = await read(page);
  await page.setViewport({ width, height: Math.min(9000, seen.height + 120) });
  const file = path.join(SHOTS, name + '.png');
  await (await page.$('#solutionBox')).screenshot({ path: file });
  console.log('     screenshot: ' + file);
}

// Each case has a page and a device of its own, so all of them run at the same time.
const cases = [];

// ---------------------------------------------------------------- 1. a true solution
cases.push(async () => {
  const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json' });
  const label0 = await page.$eval('#fullSolutionLabel', (n) => n.textContent);
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  const waiting = await read(page);
  const sand = () => page.evaluate(() => ['.upper', '.lower'].map((c) => new DOMMatrix(getComputedStyle(document.querySelector('.sol-glass ' + c)).transform).m42));
  const sand1 = await sand();
  let sand2 = sand1;
  for (let i = 0; i < 20 && !(sand2[0] !== sand1[0] && sand2[1] !== sand1[1]); i++) { await sleep(300); sand2 = await sand(); }      // a busy computer draws the first grains late
  await page.screenshot({ path: path.join(SHOTS, 'linear_1_waiting.png') });
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(300);
  const seen = await read(page);
  expect('1 no script error on the page', errors, (e) => e.length === 0);
  expect('1 the button says it is free', label0, (t) => /free/i.test(t) && !/\$/.test(t));
  expect('1 the request carries the equation and three points, and no key', calls.body, (b) => b && /tan/.test(b.equation) && Array.isArray(b.points) && b.points.length === 3 && !('licenceKey' in b));
  expect('1 the button says what is free', label0, 'Get the full solution for free');
  expect('1 the wait is shown, with a clock and what is being done now', waiting.text, (t) => /Your free solution is on its way/.test(t) && /\b0:0\d\b/.test(t) && /The AI is solving your equation\./.test(t));
  expect('1 it says that it can take several minutes, and that nobody was forgotten', waiting.text, (t) => /can take several minutes/.test(t) && /not been forgotten/.test(t) && /opens by itself/.test(t));
  expect('1 the sand of the hourglass runs: down in the upper glass, up in the lower one', [sand1, sand2], ([a, b]) => b[0] !== a[0] && b[1] !== a[1]);
  expect('1 the button counts the time while waiting', waiting.buttonLabel, (t) => /^Solving 0:0\d$/.test(t));
  expect('1 it polled until done', calls.get, (n) => n >= 3);
  expect('1 verdict: agrees', seen.verdictClass + ' | ' + seen.verdict, (t) => /\bok\b/.test(t) && /agrees with a numeric solution/.test(t));
  expect('1 boxes in order', seen.labels.join(' / '), 'Final answer / Check by substitution / Numeric check / Domain, existence and uniqueness, approximations');
  expect('1 box colours are those of the solution pages', seen.boxColours.join(' ; '),
    'rgb(234, 88, 12) rgb(255, 247, 237) ; rgb(22, 163, 74) rgb(240, 253, 244) ; rgb(14, 165, 233) rgb(240, 249, 255) ; rgb(0, 158, 150) rgb(239, 252, 250)');
  expect('1 white sheet, Arial', seen.background + ' ' + seen.font, (t) => t.startsWith('rgb(255, 255, 255)') && /Arial/.test(t));
  expect('1 mathematics rendered, none failed', [seen.katex, seen.katexErrors], (v) => v[0] > 20 && v[1] === 0);
  expect('1 slope table: two rows for each point, every difference tiny', seen.tables[0], (t) => t && t.length === 7 && t.slice(1).every((row) => Number(row[3]) < 1e-6));
  expect('1 slope table: the second row of each point is a real test (slope not 0)', seen.tables[0], (t) => t.slice(1).filter((row) => Math.abs(Number(row[2])) > 0.01).length === 3);
  expect('1 curve table: three points agree, step 0.02, ratio near 16', seen.tables[1], (t) => t && t.length === 4 && t.slice(1).every((row) => row[1] === 'agrees' && row[3] === '0.02' && Number(row[6]) > 10 && Number(row[6]) < 22));
  expect('1 the formula that was tested is shown', seen.tested, (t) => /C = y\/cos\(x\)/.test(t) && /y = C\*cos\(x\)/.test(t));
  expect('1 the footer says who wrote it and what was computed here', seen.foot, (t) => /TEST FIXTURE/.test(t) && /on your device/.test(t));
  expect('1 nothing from the answer became a script', seen.scripts, 0);
  expect('1 the button is back to its label', seen.buttonLabel, label0);
  await shot(page, 'linear_2_solution', 1500);

  // A second press with the same equation must not ask the API again.
  await page.keyboard.press('Escape');
  expect('1 Escape closes the dialog', (await read(page)).open, false);
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 5000 });
  expect('1 the same equation is not asked for twice', calls.post, 1);
  await page.close();
});

// ---------------------------------------------------------------- 2. a singular solution, bright view, phone width
cases.push(async () => {
  const { page, errors } = await openPage({ fixture: 'fixture_singular_y2.json', viewport: { width: 420, height: 900 }, theme: 'light' });
  await type(page, 'y^2');
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(300);
  const seen = await read(page);
  expect('2 no script error on the page', errors, (e) => e.length === 0);
  expect('2 verdict: agrees', seen.verdict, (t) => /agrees with a numeric solution/.test(t));
  expect('2 the violet box is there', seen.labels[seen.labels.length - 1] + ' ' + seen.boxColours[seen.boxColours.length - 1], 'Singular solution rgb(124, 58, 237) rgb(245, 243, 255)');
  expect('2 the singular solution was tested on the device', seen.text, (t) => /it satisfies the equation at 61 values of x/.test(t));
  expect('2 mathematics rendered, none failed', [seen.katex, seen.katexErrors], (v) => v[0] > 8 && v[1] === 0);
  expect('2 on a phone the result column is in view without scrolling', await page.evaluate(() => {
    const cell = document.querySelectorAll('#solutionBox table.sol-table')[1].rows[1].cells[1].getBoundingClientRect();
    const wrap = document.querySelectorAll('#solutionBox .sol-scroll')[1].getBoundingClientRect();
    return cell.right <= wrap.right + 1;
  }), true);
  await shot(page, 'singular_phone_2_solution', 420);
  await page.close();
});

// ---------------------------------------------------------------- 3. a wrong formula must be called wrong
cases.push(async () => {
  const { page, errors } = await openPage({ fixture: 'fixture_wrong_formula.json' });
  await type(page, 'y + x');
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(300);
  const seen = await read(page);
  expect('3 no script error on the page', errors, (e) => e.length === 0);
  expect('3 verdict: does NOT agree, in the red class', seen.verdictClass + ' | ' + seen.verdict, (t) => /\bbad\b/.test(t) && /does NOT agree/.test(t));
  expect('3 every point says DOES NOT AGREE', seen.tables[seen.tables.length - 1], (t) => t.slice(1).every((row) => row[1] === 'DOES NOT AGREE'));
  expect('3 the slopes are shown to differ', seen.tables[0], (t) => t.slice(1).every((row) => Number(row[3]) > 0.1));
  await shot(page, 'wrong_2_solution', 1500);
  await page.close();
});

// ---------------------------------------------------------------- 4. a reload in the middle of the wait
cases.push(async () => {
  const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', pollsBeforeDone: 3 });
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(600);
  const after = await read(page);
  expect('4 after a reload the button is still counting', after.buttonLabel, (t) => /^Solving \d:\d\d$/.test(t));
  expect('4 and the dialog is not forced open while waiting', after.open, false);
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  const done = await read(page);
  expect('4 the solution opens by itself when it is ready', done.open && /agrees with a numeric solution/.test(done.verdict), true);
  expect('4 it was asked for once only', calls.post, 1);
  await page.reload({ waitUntil: 'networkidle2' });
  const gets = calls.get;
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 10000 });
  expect('4 after another reload the solution is still on the device: no call at all', [calls.post, calls.get - gets], (v) => v[0] === 1 && v[1] === 0);
  expect('4 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
});

// ---------------------------------------------------------------- 5. what the student is told when it cannot be done
cases.push(async () => {
  let { page } = await openPage({ fixture: 'fixture_linear_tan.json', answer: (method) => method === 'POST' ? { status: 429, body: { error: 'You have already had your 3 free solutions for today. You can ask for more tomorrow.' } } : null });
  await page.click('#fullSolutionBtn');
  await page.waitForFunction(() => /No more free solutions today/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  let seen = await read(page);
  expect('5 the daily limit is said in words', seen.text, (t) => /your 3 free solutions for today/.test(t));
  expect('5 and the button is usable again', await page.$eval('#fullSolutionBtn', (b) => !b.disabled && !b.classList.contains('busy')), true);
  await page.close();

  ({ page } = await openPage({ fixture: 'fixture_linear_tan.json', answer: (method) => method === 'GET' ? { status: 200, body: { status: 'failed', error: 'This equation needed more work than one solution is allowed. Try writing it in a simpler form.' } } : null }));
  await page.click('#fullSolutionBtn');
  await page.waitForFunction(() => /No solution this time/.test(document.getElementById('solutionBox').innerText), { timeout: 15000 });
  seen = await read(page);
  expect('5 a solution that failed is said in words', seen.text, (t) => /needed more work/.test(t));
  expect('5 and nothing is left waiting', [seen.buttonLabel, await page.evaluate(() => localStorage.getItem('df.fullSolution.job'))], (v) => /free/.test(v[0]) && v[1] === null);
  await page.close();

  let posts = 0;
  ({ page } = await openPage({ fixture: 'fixture_linear_tan.json', answer: (method) => { if (method === 'POST') posts++; return null; } }));
  await type(page, 'y + )x(');
  await page.click('#fullSolutionBtn');
  await sleep(500);
  seen = await read(page);
  expect('5 an equation the page cannot read is not sent', [posts, /I did not expect "\)" here\./.test(seen.text)], (v) => v[0] === 0 && v[1] === true);
  await page.close();
});

// ---------------------------------------------------------------- 6. an equation without a closed-form solution
cases.push(async () => {
  const { page, errors } = await openPage({ fixture: 'fixture_no_closed_form.json' });
  await type(page, 'x^2 + y^2');
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(300);
  const seen = await read(page);
  expect('6 no script error on the page', errors, (e) => e.length === 0);
  expect('6 verdict: nothing to check, in the amber class - not green, not red', seen.verdictClass + ' | ' + seen.verdict, (t) => /\bunk\b/.test(t) && /no closed-form formula/.test(t));
  expect('6 boxes: answer, substitution, domain - no numeric box without numbers', seen.labels.join(' / '), 'Final answer / Check by substitution / Domain, existence and uniqueness, approximations');
  expect('6 no table of dashes: one sentence instead', [seen.tables.length, /There is no formula to compare with here/.test(seen.text)], (v) => v[0] === 0 && v[1] === true);
  expect('6 no formula is claimed to have been tested', seen.tested, '');
  expect('6 mathematics rendered, none failed', [seen.katex, seen.katexErrors], (v) => v[0] > 5 && v[1] === 0);
  await shot(page, 'no_closed_form_2_solution', 1500);
  await page.close();
});

// ---------------------------------------------------------------- 7. a second AI
cases.push(async () => {
  const payload = JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixture_linear_tan.json'), 'utf8'));
  const asked = [];
  // Astra works, then Claude checks (under a new id), then the solution is there.
  const twoModels = (end) => (method, calls) => {
    if (method === 'POST') return { status: 202, body: { id: 'resp_test_1', status: 'working', stage: 'astra' } };
    if (calls.get === 1) return { status: 200, body: { status: 'working', id: 'resp_test_1', stage: 'astra' } };
    if (calls.get <= 3) return { status: 200, body: { status: 'working', id: 'resp_test_1~sesn_test_1', stage: 'claude_checks' } };
    return { status: 200, body: { ...payload, id: 'resp_test_1~sesn_test_1', ...end } };
  };
  let { page, errors } = await openPage({ fixture: 'fixture_linear_tan.json', answer: twoModels({ by: 'astra', model: 'gpt-6.2-astra', effort: 'max', second: { result: 'approved' }, second_model: 'claude-opus-5-5' }) });
  page.on('request', (req) => { const m = /full-solution\?id=(.*)$/.exec(req.url()); if (m) asked.push(decodeURIComponent(m[1])); });
  await page.click('#fullSolutionBtn');
  await page.waitForFunction(() => /A second AI is checking it now/.test((document.getElementById('solutionNow') || {}).textContent), { timeout: 20000 });
  expect('7 the wait says that a second AI is checking now', true, true);
  await page.screenshot({ path: path.join(SHOTS, 'second_ai_1_checking.png') });
  expect('7 the new id is kept for a reload', await page.evaluate(() => JSON.parse(localStorage.getItem('df.fullSolution.job'))), (j) => j.id === 'resp_test_1~sesn_test_1' && j.stage === 'claude_checks');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(300);
  let seen = await read(page);
  expect('7 it goes on asking with the new id', asked.at(-1), 'resp_test_1~sesn_test_1');
  expect('7 confirmed: said at the top, with the name of the second AI', seen.text, (t) => /A second AI \(Claude Opus 5\.5\) solved the exercise on its own and confirms this solution\./.test(t));
  expect('7 the footer names who wrote it', seen.foot, (t) => /^Written by GPT-6\.2 Astra, reasoning effort max\./.test(t));
  expect('7 no script error on the page', errors, (e) => e.length === 0);
  await shot(page, 'second_ai_2_confirmed', 900);
  await page.close();

  ({ page, errors } = await openPage({ fixture: 'fixture_linear_tan.json', answer: twoModels({ by: 'claude', model: 'claude-opus-5-5', effort: 'max', second: { result: 'corrected' }, first_model: 'gpt-6.2-astra' }) }));
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  seen = await read(page);
  expect('7 corrected: said, and the footer names Claude', [seen.text, seen.foot], ([t, f]) => /checked the first solution and corrected it/.test(t) && /^Written by Claude Opus 5\.5/.test(f));
  await page.close();

  ({ page, errors } = await openPage({ fixture: 'fixture_linear_tan.json', answer: twoModels({ by: 'astra', model: 'gpt-6.2-astra', effort: 'max', second: { result: 'missing' } }) }));
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  seen = await read(page);
  expect('7 a second opinion that could not be had is said, in amber', await page.evaluate(() => [...document.querySelectorAll('#solutionBox .sol-verdict')].map((n) => n.className + ' | ' + n.innerText)), (v) => v.length === 2 && /\bunk\b/.test(v[1]) && /could not be asked today/.test(v[1]));
  await page.close();
});

// ---------------------------------------------------------------- 8. the wait on a phone, and the button there
cases.push(async () => {
  const { page, errors } = await openPage({ fixture: 'fixture_linear_tan.json', viewport: { width: 390, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, pollsBeforeDone: 99 });
  const seenButton = await page.evaluate(() => { const b = document.getElementById('fullSolutionBtn'); const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth, lines: Math.round(document.getElementById('fullSolutionLabel').getBoundingClientRect().height / parseFloat(getComputedStyle(b).lineHeight) || 1) }; });
  expect('8 the button fits the phone screen', seenButton, (b) => b.left >= 0 && b.right <= b.width + 0.5);
  await page.evaluate(() => document.getElementById('fullSolutionBtn').click());
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  await sleep(1500);
  await page.screenshot({ path: path.join(SHOTS, 'phone_waiting.png') });
  expect('8 the wait fits the phone screen', await page.evaluate(() => { const b = document.getElementById('solutionBox'); return [b.scrollWidth - b.clientWidth, document.documentElement.scrollWidth - innerWidth]; }), (v) => v[0] <= 0 && v[1] <= 0);
  expect('8 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
});

// ---------------------------------------------------------------- 9. the button is pressed while the opening demonstration runs
// The demonstration drags a point and types equations by itself. What is asked for must be a
// whole equation and points that somebody could have chosen, never a frame of the animation.
cases.push(async () => {
  const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', pollsBeforeDone: 99 });
  await page.waitForSelector('#introCursor.visible', { timeout: 30000 });
  await sleep(1500);                                                         // the blue point is being dragged now
  await page.evaluate(() => document.getElementById('fullSolutionBtn').click());
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  expect('9 pressed during the drag: the points are whole, not a frame of the animation', calls.body && calls.body.points, (v) => v && v.length === 3 && v.flat().every((n) => Math.abs(n * 2 - Math.round(n * 2)) < 1e-9));
  expect('9 the demonstration has ended', await page.evaluate(() => document.getElementById('introCursor').classList.contains('visible')), false);
  expect('9 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
});
cases.push(async () => {
  const { page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', pollsBeforeDone: 99 });
  // the demonstration types "sin(y') = x" letter by letter
  await page.waitForFunction(() => /^sin\(y$|^sin\(y'$|^sin\(y'\)$/.test(document.getElementById('plain')?.value || [...document.querySelectorAll('input, textarea')].map((n) => n.value).find((v) => /^sin\(y/.test(v)) || ''), { timeout: 50000, polling: 10 });
  await page.evaluate(() => document.getElementById('fullSolutionBtn').click());
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  expect('9 pressed while an equation is being typed: a whole equation is asked for', calls.body && calls.body.equation, "sin(y') = x");
  await page.close();
});

// ---------------------------------------------------------------- 10. the public page: a solution has its price
const SHOP = { url: 'https://shirsivron.gumroad.com/l/ode-solution?wanted=true', price: '$4', ready: false };
const paidPage = (more, special) => openPage({
  fixture: 'fixture_linear_tan.json', offer: { access: 'paid', price: '$4' }, ...more,
  answer: (method, calls, url) => (special && special(method, calls, url)) || (url.endsWith('/api/create-checkout') ? { status: 200, body: SHOP } : method === 'POST' && !calls.body.licenceKey ? { status: 402, body: { error: 'payment_required', price: '$4' } } : null),
});
const note = (page) => page.$eval('#payNote', (n) => n.textContent);
cases.push(async () => {
  const { page, calls, errors } = await paidPage({}, (method, c, url) => method === 'POST' && !url.endsWith('checkout') && c.body.licenceKey === 'WRONG'
    ? { status: 402, body: { error: 'That licence key was not recognised. Copy it once more from the receipt, whole.' } } : null);
  expect('10 the button names the price', await page.$eval('#fullSolutionLabel', (n) => n.textContent), 'Get the full solution - $4');
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#payLink', { timeout: 10000 });
  let seen = await read(page);
  expect('10 the window: the price, the promise, and nowhere the word free', seen.text, (t) => /Full solution - \$4/.test(t) && /You pay only for a solution that has been checked/.test(t) && /key is not used up/.test(t) && !/free/i.test(t));
  expect('10 the equation is shown as mathematics', [seen.katex, seen.katexErrors], (v) => v[0] >= 1 && v[1] === 0);
  expect('10 the green button is a link to Gumroad in a new tab', await page.$eval('#payLink', (a) => [a.textContent, a.href, a.target, a.rel]), (v) => JSON.stringify(v) === JSON.stringify(['Pay $4 on Gumroad', SHOP.url, '_blank', 'noopener']));
  expect('10 nothing was asked to be solved', calls.log.map((c) => c[0]).join(), 'create-checkout');
  await shot(page, 'pay_1_window', 1500);
  await page.setViewport({ width: 1500, height: 1000 });
  await page.click('#redeemBtn');
  expect('10 no key: said, and nothing is sent', [await note(page), calls.log.length], (v) => v[0] === 'Paste the key first.' && v[1] === 1);
  await page.type('#licenceInput', 'WRONG');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /not recognised/.test(document.getElementById('payNote').textContent), { timeout: 5000 });
  expect('10 a wrong key: said, the window stays, the button can be pressed again', await page.evaluate(() => [document.getElementById('licenceInput').value, document.getElementById('redeemBtn').disabled, !!document.getElementById('payLink')]), (v) => v[0] === 'WRONG' && !v[1] && v[2]);
  await page.evaluate(() => { document.getElementById('licenceInput').value = 'GOOD-KEY'; });
  await page.click('#redeemBtn');
  await page.waitForSelector('#solutionClock', { timeout: 5000 });
  seen = await read(page);
  expect('10 a good key: the hourglass, without the word free', seen.text, (t) => /Your solution is on its way/.test(t) && !/free/i.test(t));
  expect('10 the key and the equation went together', calls.log.at(-1), (c) => c[0] === 'full-solution' && c[1].licenceKey === 'GOOD-KEY' && /tan/.test(c[1].equation));
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await page.waitForFunction(() => /agrees with a numeric solution/.test(document.getElementById('solutionBox').innerText), { timeout: 40000 });
  expect('10 the solution opens, and the button has its price again', (await read(page)).buttonLabel, 'Get the full solution - $4');
  const n = calls.log.length;
  await page.keyboard.press('Escape');
  await page.click('#fullSolutionBtn');
  await page.waitForFunction(() => /agrees with a numeric solution/.test(document.getElementById('solutionBox').innerText), { timeout: 5000 });
  expect('10 what was bought opens again without paying and without asking', calls.log.length, n);
  expect('10 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
});
cases.push(async () => {
  const NONE = 'The AI could not find a solution of this equation that passes the check, so none is shown.';
  const { page, calls, errors } = await paidPage({ viewport: { width: 420, height: 900 } }, (method) => method === 'GET' ? { status: 200, body: { status: 'failed', error: NONE } } : null);
  await type(page, "y' = y^2 + erf(x)");
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#payLink', { timeout: 10000 });
  await shot(page, 'pay_2_window_phone', 420);
  await page.setViewport({ width: 420, height: 900 });
  await page.type('#licenceInput', 'GOOD-KEY');
  await page.click('#redeemBtn');
  await page.waitForSelector('#solutionClock', { timeout: 5000 });
  await page.reload({ waitUntil: 'networkidle2' });                        // it was paid for: that is known after a reload too
  await page.waitForFunction(() => /not charged/.test(document.getElementById('solutionBox').innerText), { timeout: 15000 });
  expect('11 no solution was found: no charge, and the key is still good', (await read(page)).text, (t) => /^\W*No solution, and no charge/.test(t) && t.includes(NONE) && /You were not charged for this: your key has not been used up/.test(t));
  await shot(page, 'pay_3_not_charged_phone', 420);
  await page.setViewport({ width: 420, height: 900 });
  await page.keyboard.press('Escape');
  await type(page, 'x*y');
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#payLink', { timeout: 10000 });
  expect('11 the next equation: the key is filled in, and nothing has to be paid', [await page.$eval('#licenceInput', (n) => n.value), await note(page)], (v) => v[0] === 'GOOD-KEY' && /still good.*nothing to pay/i.test(v[1]));
  await page.click('#redeemBtn');
  await page.waitForSelector('#solutionClock', { timeout: 5000 });
  expect('11 and it is sent with the new equation', calls.log.at(-1)[1], (b) => b.licenceKey === 'GOOD-KEY' && b.equation === 'x*y');
  expect('11 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
});
cases.push(async () => {
  let { page } = await paidPage({}, (method, c, url) => url.endsWith('checkout') ? { status: 503, body: { error: 'The solution service has reached its limit for today, so nothing can be bought now. Please come back tomorrow.' } } : null);
  await page.click('#fullSolutionBtn');
  await page.waitForFunction(() => /Something went wrong/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  expect('12 nothing can be delivered today: nobody is sent to pay', [(await read(page)).text, await page.$('#payLink')], (v) => /nothing can be bought now/.test(v[0]) && v[1] === null);
  await page.close();
  ({ page } = await paidPage({}, (method, c, url) => url.endsWith('checkout') ? { status: 200, body: { ...SHOP, url: 'https://gumroad.com.example.org/l/x' } } : null));
  await page.click('#fullSolutionBtn');
  await page.waitForFunction(() => /Something went wrong/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  expect('12 an address that is not Gumroad is never offered as the place to pay', await page.$('#payLink'), null);
  await page.close();
  ({ page } = await paidPage({}, (method, c, url) => url.endsWith('checkout') ? { status: 200, body: { ...SHOP, ready: true } } : null));
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#payLink', { timeout: 10000 }).catch(async () => console.log('     the window says: ' + (await read(page)).text.slice(0, 300)));
  expect('12 a solution that is there already: said before paying', (await read(page)).text, (t) => /This solution is ready/.test(t) && !/several minutes/.test(t));
  await page.close();
});

// ---------------------------------------------------------------- 13. the page's own points decide nothing
cases.push(async () => {
  const solved = (C) => ({ status: 200, body: { ...JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixture_wrong_formula.json'), 'utf8')), solution: {
    equation_latex: "y' = y/x + x", understood: '', classification: 'Linear.', method: 'Integrating factor.', steps: [{ text: 'Integrate:', math: 'y/x = x + C' }], has_closed_form: true,
    final_answer: { latex: 'y = x^2 + Cx', remark: '' }, general_solution: { C_of_x_and_y: C, y_of_x_and_C: '' }, check_substitution: [], check_numeric: [],
    domain: 'x is not 0.', irreversible_steps: 'None.', existence_uniqueness: 'For every x that is not 0.', singular_solutions: [], notes: '' } } });
  for (const [formula, right] of [['(y - x^2)/x', true], ['(y + x^2)/x', false]]) {
    const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', answer: (method) => method === 'GET' ? solved(formula) : null });
    await type(page, 'y/x + x');
    await page.click('#fullSolutionBtn');
    await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
    await sleep(300);
    const seen = await read(page), curve = seen.tables[seen.tables.length - 1].slice(1);
    expect('13 the points of the page lie on x = 0, where y/x is not defined', calls.body.points, (v) => v.every((q) => q[0] === 0));
    if (right) {
      expect('13 the formula is tested at other points, and agrees', seen.verdict, (t) => /agrees with a numeric solution/.test(t));
      expect('13 the table: the three points of the page, not checked, and four that agree', curve.map((row) => row[1].slice(0, 11)), (v) => v.length === 7 && v.slice(0, 3).every((t) => t === 'not checked') && v.slice(3).every((t) => t === 'agrees'));
      expect('13 it says where the slopes were compared', seen.text, (t) => /at points where the equation is defined/.test(t));
      await shot(page, 'elsewhere_2_solution', 1500);
    } else {
      expect('13 a wrong formula is called wrong there too, at every point that shows it', [seen.verdict, curve.filter((row) => row[1] === 'DOES NOT AGREE').length], (v) => /does NOT agree/.test(v[0]) && v[1] >= 5);
    }
    expect('13 no script error on the page', errors, (e) => e.length === 0);
    await page.close();
  }
});

// ---------------------------------------------------------------- 14. opened by the phone app
const APP_QUERY = '?' + new URLSearchParams({ app: '1', eq: "y' = 0.5*x*y", x0: '0.5,0,-1', y0: '1,2,-1' }) + '#a%2Bb-name';
const phone = { width: 400, height: 820, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const onlyTheSolution = (page) => page.evaluate(() => [[5, 5], [200, 60], [395, 400], [200, 800]].every(([x, y]) => document.getElementById('solutionPanel').contains(document.elementFromPoint(x, y))));
cases.push(async () => {
  const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone });
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  const seen = await read(page);
  expect('14 the solution is asked for at once, with the equation and the points of the app', calls.body, (b) => b && b.equation === "y' = 0.5*x*y" && JSON.stringify(b.points) === '[[0.5,1],[0,2],[-1,-1]]');
  expect('14 the app gives its name with every question', calls.names, (v) => v.length === 2 && v.every((n) => n === 'a+b-name'));
  expect('14 nothing else of the page is on the screen', await onlyTheSolution(page), true);
  expect('14 the wait speaks of the app', seen.text, (t) => /free solution is on its way/.test(t) && /The app tells you when the solution is ready/.test(t));
  await page.screenshot({ path: path.join(SHOTS, 'app_1_waiting.png') });
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(1500);
  expect('14 the opening demonstration does not run behind it', await page.evaluate(() => document.getElementById('introCursor').classList.contains('visible')), false);
  const fit = await page.evaluate(() => [...document.querySelectorAll('#solutionBox .sol-math, #solutionBox .sol-scroll')].map((n) => ({ over: n.scrollWidth - n.clientWidth, more: n.classList.contains('more'), size: n.style.fontSize })));
  expect('14 a long formula is written smaller, and what is still too wide says that it goes on', fit, (v) => v.length > 8 && v.some((f) => f.size) && v.every((f) => (f.over > 1) === f.more && (!f.size || parseFloat(f.size) >= 0.75)));
  const stops = await page.evaluate(() => [...document.querySelectorAll('#solutionBox .katex')].map((k) => [(k.parentNode.nextSibling || {}).textContent || '', k.querySelector('.katex-html').textContent]));
  expect('14 no line begins with the full stop or the comma after a formula', [stops.filter((s) => /^[.,;:]/.test(s[0])).length, stops.filter((s) => /[.,;:]$/.test(s[1])).length], (v) => v[0] === 0 && v[1] >= 3);
  const end = await page.evaluate(async () => { const n = document.querySelector('#solutionBox .more'); if (!n) return 'none'; n.scrollLeft = 9999; await new Promise((r) => setTimeout(r, 200)); return n.classList.contains('more'); });
  expect('14 pushed to its end, it does not say so any more', end, (v) => v === false || v === 'none');
  await page.click('#solutionClose');
  expect('14 the app is told: working, ready, close', await page.evaluate(() => window.news), (v) => v.map((w) => w.split(' ')[0]).join() === 'working,ready,close' && /^working 0 https:/.test(v[0]));
  expect('14 the page stays open behind the app', (await read(page)).open, true);
  expect('14 no visit is counted', calls.beacons, 0);
  expect('14 no script error on the page', errors, (e) => e.length === 0);
  await page.screenshot({ path: path.join(SHOTS, 'app_2_solution.png') });
  await page.close();
});
cases.push(async () => {
  let { page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, offer: { access: 'paid', price: '$4' } });
  await page.waitForFunction(() => /not available in the app/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  expect('15 after the trial: said in words, nothing is sold and nothing is asked', [(await read(page)).text, calls.post], (v) => !/\$|gumroad|pay/i.test(v[0]) && v[1] === 0);
  await page.close();
  ({ page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, answer: (m) => m === 'POST' ? { status: 402, body: { error: 'payment_required', price: '$4' } } : null }));
  await page.waitForFunction(() => /not available in the app/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  expect('15 the trial ends at that very moment: the same', [(await read(page)).text, calls.log.map((c) => c[0]).join()], (v) => !/\$|gumroad|pay/i.test(v[0]) && v[1] === 'full-solution');
  await page.close();
  ({ page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, offer: null }));
  await page.waitForFunction(() => document.getElementById('solutionBox').innerText.includes('No connection. Check the network and press the button again.'), { timeout: 10000 });
  expect('15 without a connection: said in words, nothing is asked, and the app knows', [calls.post, await page.evaluate(() => window.news)], (v) => v[0] === 0 && v[1].join() === 'failed');
  await page.close();
  ({ page, calls } = await openPage({ fixture: 'fixture_linear_tan.json' }));
  expect('15 the public page counts its visit as before, and gives no name', [calls.beacons, calls.names.join('|')], (v) => v[0] === 1 && v[1] === '');
  await page.close();
});


// ---------------------------------------------------------------- 16. the phone put the app to sleep in the middle of the work
cases.push(async () => {
  const job = (equation) => ({ 'df.fullSolution.job': { id: 'resp_from_before', equation, started: Date.now() - 90000, stage: 'astra', paid: false } });
  let { page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, kept: job("y' = 0.5*x*y") });
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  expect('16 the same equation: the wait goes on, and nothing is asked twice', [calls.post, await page.evaluate(() => window.news)], (v) => v[0] === 0 && /^working 9\d https:\S+id=resp_from_before,ready$/.test(v[1].join()));
  await page.close();
  ({ page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, kept: job("y' = x") }));
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  expect('16 another equation: the one that is asked for now', [calls.post, calls.body && calls.body.equation, (await read(page)).text], (v) => v[0] === 1 && v[1] === "y' = 0.5*x*y" && /Your equation:\s+y' = 0\.5\*x\*y/.test(v[2]));
  await page.close();
  ({ page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', viewport: phone, kept: job("y' = x") }));
  await page.waitForSelector('#fullSolutionBtn.busy', { timeout: 10000 });
  expect('16 on the public page the wait goes on, whatever is typed', calls.post, 0);
  await page.close();
  const last = { 'df.fullSolution.last': { equation: "y' = 0.5*x*y", payload: JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixture_linear_tan.json'), 'utf8')), at: Date.now() - 60000 } };
  ({ page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, kept: last }));
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  await sleep(300);
  expect('16 a solution that is still on this device: shown without asking, and the app knows', [calls.post, await page.evaluate(() => window.news)], (v) => v[0] === 0 && v[1].join() === 'ready');
  await page.close();
});
cases.push(async () => {
  const { page } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, answer: (m) => m === 'POST' ? { status: 429, body: { error: 'You have already had your 3 free solutions for today. You can ask for more tomorrow.' } } : null });
  await page.waitForFunction(() => /3 free solutions/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  expect('17 the free solutions of the day are over: said in words, and the app knows', [await page.evaluate(() => window.news), (await read(page)).text], (v) => v[0].join() === 'failed' && /No more free solutions today/.test(v[1]) && !/wrong/.test(v[1]));
  await page.close();
});

// ---------------------------------------------------------------- 18. a problem with a solution is reported on the page itself
cases.push(async () => {
  let lost = true;
  const reports = (calls) => calls.log.filter((c) => c[0] === 'report').map((c) => c[1]);
  const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, answer: (m, c, url) => url.endsWith('/api/report') ? (lost ? { status: 503, body: { error: 'The report could not be sent. Please try again in a minute.' } } : { status: 200, body: { ok: true } }) : null });
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 40000 });
  const button = () => page.evaluate(() => { const n = document.querySelector('.sol-report button'); n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return [n.textContent, r.height >= 24, r.right <= innerWidth]; });
  expect('18 every solution ends with a way to report it', await button(), (v) => v[0] === 'Report a problem with this solution' && v[1] && v[2]);
  await page.click('.sol-report button');
  await page.type('.sol-report textarea', 'Step 2: the sign is wrong.');
  await page.screenshot({ path: path.join(SHOTS, 'app_3_report.png') });
  await page.click('.sol-report .send');
  await page.waitForFunction(() => /could not be sent/.test(document.querySelector('.sol-report').innerText), { timeout: 5000 });
  expect('18 it did not arrive: said in words, and what was written is still there', await page.evaluate(() => [document.querySelector('.sol-report textarea').value, document.querySelector('.sol-report .send').disabled]), (v) => v[0] === 'Step 2: the sign is wrong.' && v[1] === false);
  lost = false;
  await page.click('.sol-report .send');
  await page.waitForFunction(() => /Thank you\. Your report was sent\./.test(document.querySelector('.sol-report').innerText), { timeout: 5000 });
  expect('18 the equation and the words are sent, with the name of the app', [reports(calls), calls.names.at(-1), await page.$('.sol-report textarea')], (v) => v[0].length === 2 && v[0][1].equation === "y' = 0.5*x*y" && v[0][1].text === 'Step 2: the sign is wrong.' && Object.keys(v[0][1]).length === 2 && v[1] === 'a+b-name' && v[2] === null);
  expect('18 the solution stays on the screen, no script error', [(await read(page)).verdict, errors.length], (v) => /Checked on your device/.test(v[0]) && v[1] === 0);
  await page.close();
});

// ---------------------------------------------------------------- 19. the phone puts the page to sleep, and wakes it
cases.push(async () => {
  const { page, calls } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, pollsBeforeDone: 99, answer: (m, c) => m === 'GET' && c.get >= 2 ? { status: 200, body: { status: 'working', id: 'resp_test_1~sesn_test_2', stage: 'claude_checks' } } : null });
  await page.waitForFunction(() => window.news.length >= 2, { timeout: 20000 });
  expect('19 the app hears where to ask, and again when a second AI joins in', await page.evaluate(() => window.news), (v) => v[0] === 'working 0 https://direction-field.vercel.app/api/full-solution?id=resp_test_1' && /^working \d+ https:\/\/direction-field\.vercel\.app\/api\/full-solution\?id=resp_test_1~sesn_test_2$/.test(v[1]) && v.length === 2);
  // Waking up three times within a moment: it asks at once, and one question at a time.
  const [n, soon] = [calls.get, await page.evaluate(async () => { for (let i = 0; i < 3; i++) document.dispatchEvent(new Event('visibilitychange')); await new Promise((r) => setTimeout(r, 700)); return true; })];
  expect('19 back in sight it asks at once, once', [soon, calls.get - n], (v) => v[1] >= 1 && v[1] <= 2);
  await page.close();
});

// ---------------------------------------------------------------- 20. the solved exercises: a list to search in
const LIST = JSON.parse(readFileSync(path.join(ROOT, 'exercises.json'), 'utf8')).items;
const listed = (page) => page.evaluate(() => ({ text: document.getElementById('solutionBox').innerText, shown: [...document.querySelectorAll('.ex-row')].filter((r) => !r.hidden).length, all: document.querySelectorAll('.ex-row').length, math: document.querySelectorAll('.ex-math .katex').length, bad: document.querySelectorAll('.katex-error').length }));
async function searchFor(page, words) {
  await page.evaluate((w) => { const n = document.getElementById('exerciseSearch'); n.value = w; n.dispatchEvent(new Event('input', { bubbles: true })); }, words);
  return (await listed(page)).shown;
}
const kind = (page, name) => page.evaluate((k) => { [...document.querySelectorAll('.ex-kinds button')].find((b) => b.textContent === k).click(); return [...document.querySelectorAll('.ex-row')].filter((r) => !r.hidden).length; }, name);
cases.push(async () => {
  const { page, calls, errors } = await paidPage({}, (method, c, url) => url.endsWith('checkout') ? { status: 200, body: { ...SHOP, ready: true } } : null);
  let fetched = 0;
  page.on('request', (r) => { if (r.url().endsWith('/exercises.json')) fetched++; });
  expect('20 the list is not loaded before somebody opens it', await page.evaluate(() => performance.getEntriesByType('resource').some((r) => /exercises/.test(r.name))), false);
  await page.click('#exercisesBtn');
  await page.waitForSelector('.ex-row', { timeout: 10000 });
  let seen = await listed(page);
  expect('20 every exercise has its row, its formula and its kind', [seen.all, seen.shown, seen.math, seen.bad], (v) => v[0] === LIST.length && v[1] === v[0] && v[2] === v[0] && v[3] === 0);
  expect('20 it says how many there are, and what one costs', seen.text, (t) => t.includes(LIST.length + ' exercises') && t.includes('after the payment ($4)'));
  await page.screenshot({ path: path.join(SHOTS, 'list_1_all.png') });
  expect('20 search: a function, with and without brackets', [await searchFor(page, 'tan'), await searchFor(page, 'cos(y)'), await searchFor(page, 'cosy')], (v) => v[0] >= 4 && v[0] < LIST.length && v[1] >= 3 && v[1] === v[2]);
  expect('20 search: a kind', await searchFor(page, 'bernoulli'), LIST.filter((e) => e.kinds.includes('Bernoulli')).length);
  const equationKey=await page.evaluate(()=>window.DFRead.read("dy/dx = -y/x").key());
  expect('20 search: a whole equation, written in another way', await searchFor(page, "dy/dx = -y/x"), LIST.filter(r=>r.key===equationKey).length);
  expect('20 nothing found: said in words', [await searchFor(page, 'arcsinh'), (await listed(page)).text], (v) => v[0] === 0 && /No exercise like this is in the list/.test(v[1]) && /gold button/.test(v[1]));
  await searchFor(page, '');
  expect('20 the kinds as buttons, together with the search', [await kind(page, 'Exact'), await searchFor(page, 'ln'), await kind(page, 'All')], (v) => v[0] === LIST.filter((e) => e.kinds.includes('Exact')).length && v[1] >= 1 && v[1] < v[0] && v[2] > v[1]);
  await searchFor(page, 'x*y^5');
  await page.click('.ex-row:not([hidden])');
  await page.waitForSelector('#payLink', { timeout: 10000 });
  expect('20 a chosen exercise is on the page, and its solution is ready', [await page.$eval('#plain', (n) => n.value), (await read(page)).text, calls.log.at(-1)], (v) => v[0] === "y' - y = x*y^5" && /This solution is ready/.test(v[1]) && v[2][0] === 'create-checkout' && v[2][1].equation === "y' - y = x*y^5");
  await page.click('.ex-back');
  await page.waitForSelector('.ex-row', { timeout: 5000 });
  expect('20 one press back to the list, which is not loaded again', [(await listed(page)).shown, fetched], (v) => v[0] === LIST.length && v[1] === 1);
  await page.keyboard.press('Escape');
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#payLink', { timeout: 10000 });
  expect('20 asked with the gold button: no way back to a list', await page.$('.ex-back'), null);
  expect('20 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
});

// ---------------------------------------------------------------- 21. the same list in the phone app
cases.push(async () => {
  const query = '?' + new URLSearchParams({ app: '1', list: '1', x0: '0,0,0', y0: '1,2,-1' }) + '#a%2Bb-name';
  const job = { 'df.fullSolution.job': { id: 'resp_from_before', equation: "y' = x", started: Date.now() - 5000, stage: 'astra', paid: false } };
  const solved = { ...JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixture_linear_tan.json'), 'utf8')), status: 'done', by: 'collection' };
  let { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query, viewport: phone, kept: job, answer: (m) => m === 'POST' ? { status: 200, body: solved } : null });
  await page.waitForSelector('.ex-row', { timeout: 10000 });
  await sleep(300);
  const seen = await listed(page);
  expect('21 the app opens the list, and nothing is asked before a choice', [seen.all, calls.post, await page.evaluate(() => window.news.join())], (v) => v[0] === LIST.length && v[1] === 0 && v[2] === 'list');
  expect('21 no price is named in the app', seen.text, (t) => /Choose one, and its full solution opens at once/.test(t) && !/\$|pay/i.test(t));
  expect('21 what is on its way in the other window is left alone', await page.evaluate(() => [localStorage.getItem('df.fullSolution.job') !== null, document.getElementById('fullSolutionBtn').classList.contains('busy')]), (v) => v[0] === true && v[1] === false);
  expect('21 every formula fits the phone', await page.evaluate(() => [...document.querySelectorAll('.ex-math')].filter((n) => n.scrollWidth - n.clientWidth > 1).map((n) => n.textContent.slice(0, 40))), (v) => v.length === 0);
  await page.screenshot({ path: path.join(SHOTS, 'app_4_list.png') });
  await searchFor(page, "y'*ln(y)");
  await page.click('.ex-row:not([hidden])');
  await page.waitForSelector('#solutionBox .sol-verdict', { timeout: 20000 });
  const news = await page.evaluate(() => window.news);
  expect('21 the app hears the equation to draw and the point of the condition', [news.map((n) => n.split(' ')[0]).join(), JSON.parse(news[1].slice(9))], (v) => v[0] === 'list,exercise,ready' && v[1].eq === "y'*ln(y) = y" && JSON.stringify(v[1].at) === '[2,1]');
  expect('21 the solution is asked for with its condition, and the way back is there', [calls.body.equation, await page.$eval('.ex-back', (n) => n.textContent)], (v) => v[0] === "y'*ln(y) = y, y(2) = 1" && v[1] === 'All solved exercises');
  await page.screenshot({ path: path.join(SHOTS, 'app_5_from_list.png') });
  expect('21 no script error on the page', errors, (e) => e.length === 0);
  await page.close();
  ({ page } = await openPage({ fixture: 'fixture_linear_tan.json', app: true, query, viewport: phone, offer: { access: 'paid', price: '$4' } }));
  await page.waitForFunction(() => /not available in the app/.test(document.getElementById('solutionBox').innerText), { timeout: 10000 });
  expect('21 after the trial the list is closed too', (await listed(page)).all, 0);
  await page.close();
});

// ---------------------------------------------------------------- 22. feedback about the app
cases.push(async () => {
  const sent = (calls) => calls.log.filter((c) => c[0] === 'report').map((c) => c[1]);
  const answer = (m, c, url) => url.endsWith('/api/report') ? { status: 200, body: { ok: true } } : null;
  for (const [app, query] of [[true, '?app=1&feedback=1&x0=0,0,0&y0=1,2,-1#a%2Bb-name'], [false, '?feedback=1']]) {
    const { page, calls, errors } = await openPage({ fixture: 'fixture_linear_tan.json', app, query, viewport: phone, answer, offer: { access: 'paid', price: '$4' } });
    await page.waitForSelector('.sol-report textarea', { timeout: 10000 });
    await sleep(1600);
    const where = app ? 'in the app' : 'on the web';
    expect('22 ' + where + ': the box is open, after the trial too, and nothing is asked', [(await read(page)).text, calls.post, app ? await page.evaluate(() => window.news.join()) : 'list'], (v) => /Your feedback/.test(v[0]) && /straight to the developer/.test(v[0]) && v[1] === 0 && v[2] === 'list');
    await page.click('.sol-report .send');
    expect('22 ' + where + ': an empty box is not sent', [sent(calls).length, (await read(page)).text], (v) => v[0] === 0 && /write a few words first/.test(v[1]));
    await page.type('.sol-report textarea', 'The arrows are too small on my phone.');
    await page.screenshot({ path: path.join(SHOTS, app ? 'app_6_feedback.png' : 'web_feedback.png') });
    await page.click('.sol-report .send');
    await page.waitForFunction(() => /Thank you\. Your feedback was sent\./.test(document.querySelector('.sol-report').innerText), { timeout: 5000 });
    expect('22 ' + where + ': the words are sent', sent(calls), (v) => v.length === 1 && v[0].equation === '(feedback)' && v[0].text === 'The arrows are too small on my phone.');
    if (!app) { await page.click('#solutionClose'); expect('22 on the web the page is behind it', await page.$eval('#shareBtn', (n) => n.getBoundingClientRect().height > 20), true); }
    expect('22 ' + where + ': no script error', errors, (e) => e.length === 0);
    await page.close();
  }
});

// ---------------------------------------------------------------- 23. links that come out of the phone app lead to no shop
cases.push(async () => {
  const seenButtons = (page) => page.evaluate(() => ['fullSolutionBtn', 'exercisesBtn', 'shareBtn'].map((id) => document.getElementById(id).getBoundingClientRect().height > 20));
  for (const [query, shop] of [['?' + new URLSearchParams({ eq: "y' = x + y", from: 'app' }), false], ['?feedback=1', false], ['?' + new URLSearchParams({ eq: "y' = x + y" }), true]]) {
    const { page, errors } = await openPage({ fixture: 'fixture_linear_tan.json', query, offer: { access: 'paid', price: '$4' } });
    expect('23 ' + query.slice(0, 40) + (shop ? ': the page with everything' : ': the drawing without anything to buy'), await seenButtons(page), (v) => v.join() === [shop, shop, true].join());
    if (!shop && query.includes('eq=')) {
      expect('23 the equation of the link is there', [await page.$eval('#plain', (n) => n.value), /\$4|full solution/i.test(await page.evaluate(() => document.body.innerText))], (v) => v[0] === "y' = x + y" && v[1] === false);
      await page.screenshot({ path: path.join(SHOTS, 'web_from_app.png') });
    }
    // Passed on with the Share button: the link of the next one is of the same kind.
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (s) => { window.copied = s; return Promise.resolve(); } } }); document.getElementById('shareBtn').click(); });
    expect('23 ' + query.slice(0, 40) + ': the link that Share gives', await page.evaluate(() => new URL(window.copied).searchParams.get('from')), shop ? null : 'app');
    expect('23 no script error', errors, (e) => e.length === 0);
    await page.close();
  }
});

// ---------------------------------------------------------------- 24. so many free solutions a day for each phone, counted by the phone
cases.push(async () => {
  const day = new Date().toDateString(), daily = { access: 'free', price: '', daily: 10 };
  const counted = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('df.fullSolution.today')));
  const open = (more) => openPage({ fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, offer: daily, ...more });
  let { page, calls } = await open({});
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  expect('24 the first solution of the day', [calls.body.today, await counted(page), (await read(page)).text], (v) => v[0] === 0 && v[1].n === 1 && /Free solutions today: 1 of 10/.test(v[2]) && /usually takes about half a minute/.test(v[2]));
  await page.close();
  ({ page, calls } = await open({ kept: { 'df.fullSolution.today': { day, n: 3, last: 'resp_old' } }, answer: (m, c) => m === 'GET' && c.get > 1 ? { status: 200, body: { status: 'failed', error: 'None passed the check.' } } : null }));
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  expect('24 the fourth: the API is told that three were started', [calls.body.today, (await counted(page)).n], (v) => v.join() === '3,4');
  await page.waitForFunction(() => /None passed the check/.test(document.getElementById('solutionBox').innerText), { timeout: 20000 });
  expect('24 it came to nothing: it is not counted', (await counted(page)).n, 3);
  await page.close();
  ({ page, calls } = await open({ kept: { 'df.fullSolution.today': { day: 'Mon Jan 05 2026', n: 10, last: 'resp_old' } } }));
  await page.waitForSelector('#solutionClock', { timeout: 10000 });
  expect('24 on another day the count begins again', [calls.body.today, (await counted(page)).n], (v) => v.join() === '0,1');
  await page.close();
});

// A hand-worked boundary problem, through the web checkout fixture and the app bridge.
cases.push(async () => {
  const equation = "y'' + 4y = 0, y(0)=0, y(pi/4)=1";
  const query = '?' + new URLSearchParams({ eq: equation });
  const solution = {
    equation_as_program: "y''+4*y=0", equation_latex: "y''+4y=0,\\quad y(0)=0,\\quad y(\\pi/4)=1",
    understood: 'The values of y are specified at two different points.',
    classification: 'Second-order linear homogeneous equation with constant coefficients.', method: 'Use the characteristic equation.',
    steps: [{ text: 'Solve the characteristic equation.', math: 'r^2+4=0,\\qquad r=\\pm 2i' },
      { text: 'Write the two real independent solutions.', math: 'y=C_1\\cos(2x)+C_2\\sin(2x)' },
      { text: 'Apply each boundary value.', math: 'C_1=0,\\qquad C_2=1' }],
    has_closed_form: true, final_answer: { latex: 'y=C_1\\cos(2x)+C_2\\sin(2x)', remark: '' },
    general_solution: { y_of_x_and_C: 'C1*cos(2*x)+C2*sin(2*x)' },
    particular_solution: { latex: 'y=\\sin(2x)', y_of_x: 'sin(2*x)' },
    check_substitution: [{ text: 'Differentiate twice and substitute.', math: "y''=-4\\sin(2x)=-4y" }],
    check_numeric: [], domain: 'All real x.', existence_uniqueness: 'The leading coefficient is one. The two boundary equations determine both constants uniquely.',
    irreversible_steps: '', singular_solutions: [], notes: '',
  };
  const done = { status: 200, body: { status: 'done', by: 'fixture', model: 'Test fixture', solution } };
  const verdict = 'Checked on your device: the formula was differentiated and put into the equation at 12 points, for 4 choices of the constants.';
  for (const [label, viewport] of [['wide', { width: 1360, height: 920 }], ['phone', phone]]) {
    const { page, calls, errors } = await paidPage({ query, viewport }, (method,c,url) =>
      method === 'POST' && url.endsWith('/api/full-solution') && c.body.licenceKey ? done : null);
    await page.waitForSelector('#eqRendered .katex');
    const canvas = await page.$('#canvas'), instruction = await canvas.evaluate(el => el.getAttribute('aria-label'));
    expect('25 ' + label + ' discrete drawing instructions', instruction, 'An equation of order 2 has no direction field. Press the gold button for its full solution.');
    if (await page.$eval('#mobileToggle', el => el.offsetHeight > 0 && !document.getElementById('arrowMode').offsetHeight)) await page.click('#mobileToggle');
    await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); });
    await page.screenshot({ path: path.join(SHOTS, 'order_03_' + label + '_before.png') });
    const state = () => page.evaluate(() => [document.querySelector('#p1').textContent, document.querySelector('#canvas').toDataURL('image/png')]);
    const before = await state();
    await canvas.click();
    await page.$eval('#arrowMode', el => { el.selectedIndex = (el.selectedIndex + 1) % el.options.length; el.dispatchEvent(new Event('change')); });
    const after = await state();
    expect('25 ' + label + ' points and field image stay fixed', after[0] === before[0] && after[1] === before[1] && after[1].startsWith('data:image/png'), true);
    expect('25 ' + label + ' all controls are present', await page.evaluate(() =>
      ['#p1','#p2','#p3','#arrowMode','#exportPng','#shareBtn','#exercisesBtn','#fullSolutionBtn'].every(s => document.querySelector(s)?.getBoundingClientRect().width > 0)), true);
    // Capture just the local actions the Share and PNG buttons request.
    const exported = await page.evaluate(async () => {
      let url, png;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => { url = s; } } });
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { png = this.download === 'direction-field.png' && this.href.startsWith('data:image/png'); };
      try { document.querySelector('#exportPng').click(); document.querySelector('#shareBtn').click(); }
      finally { HTMLAnchorElement.prototype.click = click; }
      await Promise.resolve();
      return [png, new URL(url).searchParams.get('eq')];
    });
    expect('25 ' + label + ' PNG and shared equation', exported, v => v[0] && v[1] === equation);
    await page.waitForFunction(() => !document.querySelector('.toast.show'), { timeout: 5000 });
    await page.click('#fullSolutionBtn');
    await page.waitForSelector('#licenceInput', { visible: true });
    await page.type('#licenceInput', 'LOCAL-FIXTURE');
    await page.click('#redeemBtn');
    await page.waitForSelector('#solutionBox .sol-answer', { visible: true });
    const seen = await read(page);
    expect('25 ' + label + ' device verdict', seen.verdict, verdict);
    expect('25 ' + label + ' checked particular and typeset steps', seen, v => v.katex > 3 && !v.katexErrors && !v.tables.length && /Conditions checked on your device: 2/.test(v.text));
    expect('25 ' + label + ' paid request uses the equation without graph points or trial count',
      calls.body, b => b.equation === equation && !('points' in b) && !('today' in b));
    expect('25 ' + label + ' no page errors', errors.length, 0);
    await page.screenshot({ path: path.join(SHOTS, 'order_03_' + label + '_solution.png') });
    await page.close();
  }
  const dailyKey = 'df.fullSolution.today', job = 'resp_higher_fixture';
  const { page, calls, errors } = await openPage({ app: true, viewport: phone, query: query + '&app=1',
    offer: { access: 'free', price: '', daily: 10 },
    kept: { [dailyKey]: { day: new Date().toDateString(), n: 9, last: 'resp_previous' } },
    answer: method => method === 'POST' ? { status: 202, body: { status: 'working', id: job } } : done });
  await page.waitForSelector('#solutionBox .sol-answer', { visible: true });
  expect('25 app bridge gets the same local verdict', (await read(page)).verdict, verdict);
  expect('25 app bridge submits the phone count and only the typed ODE data', calls.body,
    b => b.equation === equation && b.today === 9 && !('points' in b));
  expect('25 a new higher-order solution counts once as the tenth free solution',
    [calls.post, await page.evaluate(key => JSON.parse(localStorage.getItem(key)).n, dailyKey)], v => v[0] === 1 && v[1] === 10);
  expect('25 app bridge has no page errors', errors.length, 0);
  await page.close();
});

cases.push(async () => {
  const {ordinaryAiry,seriesAnswer}=await import('./series-cases.mjs');
  const harmonic='C1*cos(x)+C2*sin(x)';
  const endpoint = (value,count,formula) => ({
    equation:"y''+y=0,y(0)=0,y(pi)="+value,
    solution:{classification:'Linear boundary problem.',steps:[],general_solution:{y_of_x_and_C:harmonic},
      final_answer:{latex:'y=C_1\\cos x+C_2\\sin x'},has_closed_form:true,particular_solution:{
        latex:count==='none' ? '\\varnothing' : 'y=C_2\\sin x',how_many:count,y_of_x:formula}},
  });
  const series={equation:ordinaryAiry.equation,solution:{...seriesAnswer(ordinaryAiry),classification:'Ordinary point at the origin.',
    steps:[{text:'Compare equal powers.',math:'(k+2)(k+1)a_{k+2}=-a_{k-1}'}],
    final_answer:{latex:'y=C_1(1-x^3/6+x^6/180)+C_2(x-x^4/12)+O(x^7)',remark:'The two Airy series converge for every real x.'}}};
  for (const [label,viewport] of [['wide',{width:1360,height:920}],['phone',phone]]) {
    const {page}=await paidPage({viewport,query:'?'+new URLSearchParams({eq:'(D^2+a^2)y=cos(b*x)'})});
    await page.waitForSelector('#eqRendered .katex');
    expect('26 '+label+' private constants stay out of the reading note',await page.$eval('#parsed',e=>e.textContent),s=>!/\b[ab] = [0-9]/.test(s));
    expect('26 '+label+' ordinary web view shows the public price',await page.$eval('#fullSolutionLabel',e=>e.textContent),'Get the full solution - $4');
    await page.screenshot({path:path.join(SHOTS,'order_05_'+label+'_before.png')});
    await page.close();
  }
  for (const [label,fixture,viewport] of [['none',endpoint(1,'none',null),{width:1360,height:920}],
    ['many',endpoint(0,'infinitely many','C2*sin(x)'),phone],['series',series,phone]]) {
    const {equation,solution}=fixture;
    const {page,errors}=await openPage({viewport,app:true,query:'?'+new URLSearchParams({app:'1',eq:equation}),
      answer:()=>({status:200,body:{status:'done',by:'fixture',solution}})});
    await page.waitForSelector('#solutionBox .sol-answer');
    const seen=await read(page);
    expect('26 '+label+' device verifies',seen.verdictClass,c=>c.includes('ok'));
    if (label==='none') expect('26 explains inconsistent conditions',seen.text,s=>s.includes('No solution satisfies these conditions') && s.includes('augmented rank 2'));
    if (label==='many') expect('26 shows the entire remaining family',seen.text,s=>s.includes('Infinitely many solutions satisfy these conditions') && s.includes('1 free constant'));
    if (label==='series') expect('26 distinguishes solution degree and residual cancellation',seen.verdict,s=>s.includes('all terms up to x^4 cancel') && s.includes('through power 6'));
    expect('26 '+label+' no rendering errors',errors.length+seen.katexErrors,0);
    await page.screenshot({path:path.join(SHOTS,'order_05_'+label+'_solution.png')});
    await page.close();
  }
});

const offlineWait = 'No connection at the moment. The solution is still being made. This page goes on by itself when the connection is back.';
const offlineStart = 'No connection. Check the network and press the button again.';
const savedJob = page => page.evaluate(() => JSON.parse(localStorage.getItem('df.fullSolution.job')));
const dailyCount = page => page.evaluate(() => JSON.parse(localStorage.getItem('df.fullSolution.today'))?.n || 0);
const waitForOffline = page => page.waitForFunction(text => document.querySelector('#solutionNow')?.textContent === text, {}, offlineWait);
const trial = { fixture: 'fixture_linear_tan.json', app: true, query: APP_QUERY, viewport: phone, offer: { access: 'free', daily: 10 } };

cases.push(async () => {
  let disconnected = true;
  const reads = [];
  const { page, calls } = await openPage({ ...trial, pollsBeforeDone: 0, answer(method) {
    if (method === 'GET') { reads.push(Date.now()); if (disconnected) return { abort: true }; }
  } });
  await waitForOffline(page);
  await sleep(60050);
  expect('27 a full minute offline keeps the hourglass, job and one start', [(await read(page)).text, (await savedJob(page))?.id, calls.post, await dailyCount(page)],
    ([text,id,post,count]) => text.includes(offlineWait) && id === 'resp_test_1' && post === 1 && count === 1);
  expect('27 automatic retries slow down and continue during the minute', reads.length, n => n >= 5 && n <= 7);
  disconnected = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('.sol-verdict', {timeout: 5000});
  expect('27 reconnect finishes by GET and removes the completed job', [calls.post, await savedJob(page)], v => v[0] === 1 && v[1] === null);
  await page.close();
});

cases.push(async () => {
  const assignments = new Map();
  const { page, calls } = await openPage({ fixture: trial.fixture, pollsBeforeDone: 0, answer(method,c) {
    if (method !== 'POST') return;
    if (!assignments.has(c.body.equation)) { assignments.set(c.body.equation, 'resp_delivered'); return {abort:true}; }
    return {status:202,body:{status:'working',id:assignments.get(c.body.equation)}};
  } });
  await page.evaluate(() => Object.defineProperty(navigator,'onLine',{configurable:true,value:false}));
  await page.click('#fullSolutionBtn');
  const waitStart = () => page.waitForFunction(text => document.querySelector('#solutionPanel').classList.contains('open') &&
    document.querySelector('#solutionBox').innerText.includes(text), {}, offlineStart);
  await waitStart();
  expect('28 an offline press sends nothing and counts nothing', [calls.post, await dailyCount(page)], v => v.join() === '0,0');
  await page.click('#solutionClose');
  await page.waitForFunction(()=>!document.querySelector('#solutionPanel').classList.contains('open'));
  await page.evaluate(() => { delete navigator.onLine; });
  await Promise.all([page.waitForRequest(req=>req.method()==='POST' && req.url().endsWith('/api/full-solution')),
    page.click('#fullSolutionBtn')]);
  await waitStart();
  expect('28 the start reached the service but the lost reply counts nothing', [assignments.size, calls.post, await dailyCount(page)], v => v.join() === '1,1,0');
  await page.click('#solutionClose');
  await page.waitForFunction(()=>!document.querySelector('#solutionPanel').classList.contains('open'));
  await page.click('#fullSolutionBtn');
  await page.waitForSelector('#solutionClock');
  expect('28 the next press joins that assignment and counts it once', [(await savedJob(page)).id, assignments.size, await dailyCount(page)], v => v.join() === 'resp_delivered,1,1');
  await page.close();
});

cases.push(async () => {
  const first = await openPage({...trial, answer: m => m === 'GET' ? {abort:true} : null});
  await waitForOffline(first.page);
  const context = first.page.browserContext(), id = (await savedJob(first.page)).id;
  await first.page.close();
  const other = await openPage({...trial, context, query:'?app=1&eq=y%27%3D3x#DF-Test', offer:null});
  await other.page.waitForFunction(text=>document.querySelector('#solutionBox').innerText.includes(text),{},offlineStart);
  expect('29 opening another equation offline preserves the original job',(await savedJob(other.page)).id,id);
  await other.page.close();
  let disconnected = true;
  const reopened = await openPage({...trial, context, offer:null, pollsBeforeDone:0, answer: m => m === 'GET' && disconnected ? {abort:true} : null});
  await waitForOffline(reopened.page);
  expect('29 reopening offline restores the same id without a POST', [(await savedJob(reopened.page)).id,reopened.calls.post,await dailyCount(reopened.page)], v=>v.join() === [id,0,1].join());
  disconnected = false;
  await reopened.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await reopened.page.waitForSelector('.sol-verdict',{timeout:5000});
  expect('29 becoming visible recovers the saved answer', await savedJob(reopened.page),null);
  await reopened.page.close();
});

cases.push(async () => {
  let disconnected = true;
  const older = { id:'resp_still_here', equation:"y' = 0.5*x*y", first:'resp_still_here', started:Date.now()-3600000, lastAnswer:Date.now()-1200000+5000 };
  const { page,calls } = await openPage({...trial,kept:{'df.fullSolution.job':older},pollsBeforeDone:0,answer:m=>m==='GET' && disconnected ? {abort:true}:null});
  await waitForOffline(page);
  await sleep(6000);
  expect('30 time with the page closed is no silence of the service',[(await savedJob(page)).paused,(await read(page)).text.includes(offlineWait)],v=>v.join()==='false,true');
  await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 1200000; });      // twenty minutes later, awake all the time
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('df.fullSolution.job'))?.paused,{timeout:25000});
  expect('30 twenty minutes of silence leave a resumable id',[(await savedJob(page)).id,calls.post], v=>v.join()==='resp_still_here,0');
  disconnected=false;
  await page.evaluate(()=>document.querySelector('#fullSolutionBtn').click());
  await page.waitForSelector('.sol-verdict',{timeout:5000});
  expect('30 the gold button uses the saved GET even after an hour', [calls.post,await savedJob(page)], v=>v[0]===0 && v[1]===null);
  await page.close();
});

cases.push(async () => {
  let disconnected = true;
  const { page,calls } = await openPage({...trial,pollsBeforeDone:0,answer:m=>m==='GET' && disconnected ? {abort:true}:null});
  await waitForOffline(page);
  await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 3 * 3600000; document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(2500);
  expect('30b a phone that slept for three hours goes on waiting',[(await savedJob(page)).paused,(await read(page)).text.includes(offlineWait)],v=>v.join()==='false,true');
  disconnected = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('.sol-verdict',{timeout:5000});
  expect('30b and then finds its solution without a second start',calls.post,1);
  await page.close();
  const old = { id:'resp_of_yesterday', equation:"y' = 0.5*x*y", first:'resp_of_yesterday', started:Date.now()-25*3600000, lastAnswer:Date.now()-25*3600000, paused:true };
  const next = await openPage({fixture:trial.fixture,kept:{'df.fullSolution.job':old}});
  await sleep(1500);
  expect('30b a job of yesterday is forgotten without a word',[await savedJob(next.page),await next.page.evaluate(()=>!!document.querySelector('#solutionBox') && document.querySelector('#solutionBox').offsetParent!==null && document.querySelector('#solutionBox').innerText.includes('stopped answering'))],v=>v[0]===null && v[1]===false);
  await next.page.close();
});

cases.push(async () => {
  for (const status of [404,429]) {
    let terminal = false;
    const {page,calls} = await openPage({...trial, answer: m => m === 'GET' ? (terminal
      ? {status,body:{error:status===404 ? 'Unknown job' : 'Daily limit'}}
      : {status:502,body:{error:'Temporary failure'}}) : null});
    await waitForOffline(page);
    expect('31 a temporary service error keeps the job before '+status,(await savedJob(page)).id,'resp_test_1');
    terminal=true;
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForFunction(()=>!localStorage.getItem('df.fullSolution.job'));
    expect('31 a definitive service reply ends the wait '+status,[(await read(page)).text,calls.post],
      ([text,posts]) => text.includes(status===404 ? 'Unknown job' : 'Daily limit') && posts===1);
    await page.close();
  }
});

cases.push(async () => {
  const higher=LIST.filter(r=>r.order>1), candidates=higher;
  const catalog={items:LIST};
  const modelAnswer={status:'done',id:'pool:h001',by:'astra',model:'fixture-model',effort:'fixture-effort',second:null,
    equation:candidates[0].eq,solution:{classification:'Linear homogeneous equation.',steps:[],has_closed_form:true,
      general_solution:{y_of_x_and_C:'C1*exp(-3*x)+C2*exp(-4*x)'},final_answer:{latex:'y=C_1 e^{-3x}+C_2 e^{-4x}'},singular_solutions:[]}};
  const {page,calls,errors}=await openPage({...trial,query:'?app=1&list=1#DF-Test',viewport:{...phone,width:360,height:800,deviceScaleFactor:1},
    catalog,answer:m=>m==='POST'?{status:200,body:modelAnswer}:null});
  await page.waitForSelector('.ex-section:nth-last-child(1) .ex-row');
  await page.evaluate(()=>document.fonts.ready);
  const layout=await page.evaluate(async()=>{
    const start=performance.now();
    document.getElementById('exercisesBtn').click();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const sections=[...document.querySelectorAll('.ex-section')];
    return {openMs:Math.round(performance.now()-start),titles:sections.map(s=>s.querySelector('h3').textContent),
      counts:sections.map(s=>s.querySelectorAll('.ex-row').length),chips:[...document.querySelectorAll('.ex-filters [role=group]')].map(s=>s.getAttribute('aria-label')),
      overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
      clipped:sections.flatMap(s=>[...s.querySelectorAll('.ex-math')]).filter(n=>n.scrollWidth-n.clientWidth>1).length};
  });
  expect('32 both labeled row and filter groups at 360 pixels',layout,v=>v.counts.join()===[LIST.length-higher.length,higher.length].join() && v.titles.join()==='First order,Second order and higher' && v.chips.join()===v.titles.join());
  expect('32 all formulas are typeset without page overflow or clipped rows',[await listed(page),layout],([s,l])=>s.math===LIST.length && s.bad===0 && l.overflow===0 && l.clipped===0);
  await page.screenshot({path:path.join(SHOTS,'order_07_list_first_360.png')});
  const times=await page.evaluate(()=>{
    const input=document.getElementById('exerciseSearch'), times=[];
    for (const words of ['sin','y','Frobenius','x','Second order','']) {
      const before=performance.now();input.value=words;input.dispatchEvent(new Event('input',{bubbles:true}));
      document.getElementById('solutionBox').getBoundingClientRect();times.push(performance.now()-before);
    }
    return times.map(Math.round);
  });
  console.log('LIST_MEASURE warm_open_ms='+layout.openMs+' max_filter_ms='+Math.max(...times)+' width=360 rows='+LIST.length);
  await searchFor(page,'sin');
  expect('32 one search finds exercises in both sections',await page.$$eval('.ex-section:not([hidden])',s=>s.length),2);
  await searchFor(page,'');
  expect('32 the Frobenius chip matches both singular exercises',await kind(page,'Frobenius'),2);
  await kind(page,'All');
  const n=await searchFor(page,'Second order');
  expect('32 the requested higher-order group can be found by name',n,higher.length);
  await page.screenshot({path:path.join(SHOTS,'order_07_list_higher_360.png')});
  await page.click('.ex-row:not([hidden])');
  await page.waitForSelector('.sol-foot',{timeout:10000});
  const messages=await page.evaluate(()=>window.news);
  expect('32 build 26 receives its supported higher-order equation with no graph point',JSON.parse(messages.find(s=>s.startsWith('exercise ')).slice(9)),v=>v.eq===candidates[0].eq && v.at===null);
  expect('32 the exercise opens by collection ID and credits the AI',[(await read(page)).foot,calls.body,calls.post,await dailyCount(page)],([foot,body,post,count])=>foot.includes('Solved by the AI and checked by calculation') && !foot.includes('Shir Sivroni') && body.exercise==='h001' && post===1 && count===0);
  expect('32 higher-order list has no page errors',errors.length,0);
  await page.close();
});

cases.push(async () => {
  const higher=LIST.filter(it=>it.order>1);
  if (!higher.length) return;
  const {page,calls,errors}=await openPage({...trial,query:'?app=1&list=1#DF-Test',
    viewport:{...phone,width:360,height:800,deviceScaleFactor:1}});
  await page.waitForSelector('.ex-section .ex-row');
  await page.evaluate(()=>document.fonts.ready);
  const seen=await listed(page);
  expect('33 the actual bundled index typesets each approved row', [seen.all,seen.math,seen.bad],v=>v.join()===[LIST.length,LIST.length,0].join());
  await page.screenshot({path:path.join(SHOTS,'order_10_all_360.png')});
  const firstKinds=['Separable','Linear','Exact','Homogeneous','Substitution','Integrating factor','Bernoulli','Riccati','Lagrange','Solved for x, y or p','Logistic','Initial values','Clairaut'];
  const firstButtons=await page.$$eval('.ex-filters [aria-label="First order"] button',buttons=>buttons.map(b=>b.textContent).sort());
  expect('33 only the student-facing first-order methods are offered',firstButtons,got=>got.join()===firstKinds.toSorted().join());
  for(const name of firstKinds){
    expect('33 first-order filter '+name,await kind(page,name),LIST.filter(r=>r.kinds.includes(name)).length);
  }
  await page.evaluate(()=>document.querySelector('.ex-kinds button.on:not(:first-child)')?.scrollIntoView({block:'nearest',inline:'center'}));
  await page.screenshot({path:path.join(SHOTS,'order_10_clairaut_360.png')});
  await kind(page,'All');
  expect('33 the higher-order filter contains precisely the bundled rows',await searchFor(page,'Second order'),higher.length);
  await page.screenshot({path:path.join(SHOTS,'order_07_approved_higher_360.png')});
  expect('33 the actual phone list has no clipped visible formulas, no script errors and no solver request',
    [await page.$$eval('.ex-row:not([hidden]) .ex-math',nodes=>nodes.filter(n=>n.scrollWidth-n.clientWidth>1).length),errors.length,calls.post],v=>v.join()==='0,0,0');
  await page.close();
});

cases.push(async () => {
  const [worked]=JSON.parse(readFileSync(path.join(ROOT,'test','fixture_regular_ivps.json'),'utf8'));
  const {page,errors}=await openPage({app:true,viewport:phone,query:'?'+new URLSearchParams({app:'1',eq:worked.equation}),
    answer:()=>({status:200,body:{status:'done',by:'fixture',second:{result:'approved'},...worked}})});
  await page.waitForSelector('#solutionBox .sol-answer');
  const seen=await page.evaluate(()=>({
    note:document.querySelector('.sol-answer .sol-small')?.textContent,
    green:[...document.querySelectorAll('.sol-verdict.ok')].map(e=>e.textContent),
    conditions:document.querySelectorAll('.sol-answer')[1]?.innerText
  }));
  expect('34 note belongs to the general formula',seen.note,'This general formula was not checked by calculation.');
  expect('34 only the checked particular is green',seen.green,v=>v.length===1 && v[0].includes('solution of the typed conditions') && v[0].includes('12 points'));
  expect('34 the student sees both typed conditions checked',seen.conditions,s=>s.includes('Conditions checked on your device: 2'));
  expect('34 regular IVP has no page errors',errors.length,0);
  await page.close();
});

const ONLY = Number(process.env.CASE) || 0;        // CASE=12: that one alone
await Promise.all(cases.map((run, i) => (ONLY && ONLY !== i + 1 ? Promise.resolve() : run()).catch((e) => { failed++; console.log('FAIL case ' + (i + 1) + ' stopped: ' + e.message); })));

await browser.close();
server.close();
console.log(failed ? '\nFAILED: ' + failed : '\nALL PASS');
process.exit(failed ? 1 : 0);
