// node test/join-page.test.mjs [folder for pictures] - the students' form in a windowless browser, as on a phone.
// The API is not called and none of the three links is opened.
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
const TYPES = { '.html': 'text/html; charset=utf-8', '.webp': 'image/webp' };
const server = createServer((req, res) => {
  let file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
  if (req.url.endsWith('/')) file = path.join(file, 'index.html');
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/join/';

let failed = 0;
const expect = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got)));
};
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new' });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [], sent = [];
let answers = [[503, { error: 'The form could not be sent. Please try again in a minute.' }], 'lost', [200, { ok: true }]];
page.on('pageerror', (e) => errors.push(e.message));
await page.setRequestInterception(true);
page.on('request', (req) => {
  if (!req.url().startsWith('https://direction-field.vercel.app/')) return req.url().startsWith('http://127.0.0.1') || req.url().startsWith('data:') ? req.continue() : req.abort();
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  if (req.method() === 'OPTIONS') return req.respond({ status: 200, headers });
  sent.push([req.method(), req.url(), JSON.parse(req.postData())]);
  const a = answers.shift();
  if (a === 'lost') return req.abort();
  req.respond({ status: a[0], headers, contentType: 'application/json', body: JSON.stringify(a[1]) });
});
await page.goto(base, { waitUntil: 'load' });
const see = () => page.evaluate(() => ({ form: !document.getElementById('form').hidden, steps: !document.getElementById('steps').hidden, wrong: document.getElementById('wrong').textContent, at: document.activeElement.id, button: document.getElementById('send').textContent }));
const press = async (id) => { await page.evaluate((i) => document.getElementById(i).scrollIntoView({ block: 'center' }), id); await page.tap('#' + id); await new Promise((r) => setTimeout(r, 250)); };
await page.screenshot({ path: path.join(SHOTS, 'join_1_top.png') });
expect('the page opens with the form, without the links', [(await see()).form, (await see()).steps], [true, false]);
expect('   the pictures are there, not stretched, and nothing is wider than the phone', await page.evaluate(() => [[...document.images].every((i) => i.naturalWidth === 480 && Math.abs(i.clientHeight / i.clientWidth - i.naturalHeight / i.naturalWidth) < 0.03), document.documentElement.scrollWidth]), [true, 390]);
expect('   the form begins on the first screen', await page.evaluate(() => document.getElementById('email').getBoundingClientRect().bottom < innerHeight), true);
const said = [];
await press('send'); said.push((await see()).at);
await page.type('#email', 'asha.rao@gmail.com'); await press('send'); said.push((await see()).at);
await page.type('#phone', '+91 98765 43210'); await press('send'); said.push((await see()).at);
await page.select('#study', 'btech'); await press('send'); said.push((await see()).at);
expect('what is missing is asked for, one after the other', said, ['email', 'phone', 'study', 'adult']);
expect('   and nothing was sent', sent.length, 0);
await page.screenshot({ path: path.join(SHOTS, 'join_2_form.png') });
await press('adult'); await press('send');
expect('the service is busy: its own words, the form stays', await see(), { form: true, steps: false, wrong: 'The form could not be sent. Please try again in a minute.', at: 'send', button: 'Send and get the app' });
await press('send');
expect('no connection', (await see()).wrong, 'The form could not be sent. Please check your connection and try again.');
await press('send'); await new Promise((r) => setTimeout(r, 700));
expect('sent: the three links appear', [(await see()).form, (await see()).steps], [false, true]);
expect('   what was sent', sent.at(-1), ['POST', 'https://direction-field.vercel.app/api/join', { email: 'asha.rao@gmail.com', phone: '+91 98765 43210', study: 'btech', adult: true, website: '' }]);
await page.screenshot({ path: path.join(SHOTS, 'join_3_steps.png') });
const links = await page.$$eval('#steps a', (a) => a.map((x) => x.href));
expect('   to the group, the test and the app', [links.length, links[1], links[2]], [3, 'https://play.google.com/apps/testing/com.shirsivroni.direction_field', 'https://play.google.com/store/apps/details?id=com.shirsivroni.direction_field']);
if (/@@/.test(await page.content())) console.log('     NOTE: the address of the group is not in the page yet');
await page.reload({ waitUntil: 'load' });
expect('who comes back finds the links again', [(await see()).form, (await see()).steps], [false, true]);
expect('no errors in the page', errors, []);
await browser.close(); server.close();
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
