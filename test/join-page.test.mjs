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
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webp': 'image/webp' };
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
  console.log((ok ? 'ok   ' : 'FAIL ') + name);
};
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new' });
const page = await browser.newPage();
const phone={width:390,height:844,deviceScaleFactor:1,isMobile:true,hasTouch:true};
const desktop={width:1280,height:900,deviceScaleFactor:1,isMobile:false,hasTouch:false};
await page.setViewport(phone);
async function screenshots(name) {
  for (const viewport of [desktop,phone]) {
    await page.setViewport(viewport);
    await page.evaluate(()=>{ document.documentElement.style.scrollBehavior='auto'; window.scrollTo({top:0,behavior:'instant'}); });
    expect(name+' fits at '+viewport.width,await page.evaluate(()=>document.documentElement.scrollWidth),viewport.width);
    await page.screenshot({path:path.join(SHOTS,'order08_'+name+'_'+viewport.width+'.png'),fullPage:true});
  }
}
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
const exerciseTotal=JSON.parse(readFileSync(path.join(ROOT,'exercises.json'),'utf8')).items.length;
await page.waitForFunction(n=>document.getElementById('exerciseCount').textContent.startsWith(n+' '),{},exerciseTotal);
expect('join shows the size of the bundled collection',await page.$eval('#exerciseCount',n=>n.textContent),exerciseTotal+' solved exercises are inside.');
const see = () => page.evaluate(() => ({ form: !document.getElementById('form').hidden, steps: !document.getElementById('steps').hidden, wrong: document.getElementById('wrong').textContent, at: document.activeElement.id, button: document.getElementById('send').textContent }));
const press = async (id) => { await page.evaluate((i) => document.getElementById(i).scrollIntoView({ block: 'center' }), id); await page.tap('#' + id); await new Promise((r) => setTimeout(r, 250)); };
await page.screenshot({ path: path.join(SHOTS, 'join_1_top.png') });
await screenshots('form');
expect('the page opens with the three links; the optional form is there, closed', [(await see()).steps, await page.$eval('#more', (d) => d.open), await page.$eval('#thanks', (x) => x.hidden)], [true, false, true]);
await page.click('#more summary');
expect('   the pictures are there, not stretched, and nothing is wider than the phone', await page.evaluate(() => [[...document.images].every((i) => i.naturalWidth === 480 && Math.abs(i.clientHeight / i.clientWidth - i.naturalHeight / i.naturalWidth) < 0.03), document.documentElement.scrollWidth]), [true, 390]);
expect('   the three links are on the first screen', await page.$$eval('#steps li a', (a) => a.filter((x) => x.getBoundingClientRect().bottom <= innerHeight).length), 3);
const said = [];
await press('send'); said.push((await see()).at);
await page.type('#email', 'asha.rao@gmail.com'); await press('send'); said.push((await see()).at);
await page.type('#phone', '+91 98765 43210'); await press('send'); said.push((await see()).at);
await page.select('#study', 'btech'); await press('send'); said.push((await see()).at);
const correction="Please write one differential equation, for example y'' + 4y = sin 2x";
expect('the equation field uses the requested correction',(await see()).wrong,correction);
await page.type('#equation','algebra = 2'); await press('send');
expect('a non-equation keeps focus and the correction',[(await see()).at,(await see()).wrong],['equation',correction]);
const equation="x''(t) + 4x = t";
await page.$eval('#equation',e=>{e.value='';}); await page.type('#equation',equation); await press('send'); said.push((await see()).at);
expect('what is missing is asked for, one after the other', said, ['email', 'phone', 'study', 'equation', 'adult']);
expect('   and nothing was sent', sent.length, 0);
await page.screenshot({ path: path.join(SHOTS, 'join_2_form.png') });
await press('adult'); await press('send');
expect('the service is busy: its own words, the form stays', await see(), { form: true, steps: true, wrong: 'The form could not be sent. Please try again in a minute.', at: 'send', button: 'Send' });
await press('send');
expect('no connection', (await see()).wrong, 'The form could not be sent. Please check your connection and try again.');
expect('a failed send has no saved form or equation',await page.evaluate(()=>[localStorage.getItem('df.join.sent'),localStorage.getItem('df.join.equation')]),[null,null]);
await press('send'); await new Promise((r) => setTimeout(r, 700));
expect('sent: thanks instead of the form, the three links stay', [(await see()).form, (await see()).steps, await page.$eval('#thanks', (x) => !x.hidden)], [false, true, true]);
expect('   what was sent', sent.at(-1), ['POST', 'https://direction-field.vercel.app/api/join', { email: 'asha.rao@gmail.com', phone: '+91 98765 43210', study: 'btech', equation, adult: true, website: '' }]);
expect('the fourth step has the exact course equation',await page.$eval('#savedEquation',e=>e.value),equation);
await screenshots('steps');
await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>{window.copied=s;}}}));
await press('copyEquation');
expect('copy uses the original equation',await page.evaluate(()=>[window.copied,document.getElementById('copyStatus').textContent]),[equation,'Copied.']);
await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('unavailable');}}}));
await press('copyEquation');
expect('manual copy selects the whole equation',await page.$eval('#savedEquation',e=>e.value.slice(e.selectionStart,e.selectionEnd)),equation);
await page.screenshot({ path: path.join(SHOTS, 'join_3_steps.png') });
const links = await page.$$eval('#steps li a', (a) => a.map((x) => x.href));
expect('   to the group, the test and the app', [links.length, links[1], links[2]], [3, 'https://play.google.com/apps/testing/com.shirsivroni.direction_field', 'https://play.google.com/store/apps/details?id=com.shirsivroni.direction_field']);
if (/@@/.test(await page.content())) console.log('     NOTE: the address of the group is not in the page yet');
await page.reload({ waitUntil: 'load' });
expect('who comes back finds the links again', [(await see()).form, (await see()).steps], [false, true]);
expect('the returning student gets the same exact equation',await page.$eval('#savedEquation',e=>e.value),equation);
await page.evaluate(()=>localStorage.removeItem('df.join.equation')); await page.reload({waitUntil:'load'});
expect('an older sent record retains its steps without a made-up equation',await page.evaluate(()=>[
  !document.getElementById('steps').hidden,document.getElementById('ownEquation').hidden]),[true,true]);
// whoever is not signed in to Google sees no Join button on the page of the group
expect('step 1 leads over the sign-in to the group',await page.evaluate(()=>new URL(document.querySelector('#steps li a').href).searchParams.get('continue')),'https://groups.google.com/g/ode-direction-field-testers/about');
expect('the second way in is an e-mail to the group',await page.evaluate(()=>{ localStorage.removeItem('df.join.step1'); const a=document.querySelector('#byMail a'); a.addEventListener('click',(e)=>e.preventDefault(),{once:true}); a.click(); return [a.href.split('?')[0],localStorage.getItem('df.join.step1')]; }),['mailto:ode-direction-field-testers+subscribe@googlegroups.com','1']);
// the order of the three presses
const pressStep=async(n)=>page.evaluate((n)=>{ const a=document.querySelectorAll('#steps li a')[n-1]; let went=false; const stop=(e)=>{ went=!e.defaultPrevented; e.preventDefault(); }; a.addEventListener('click',stop,{once:true}); a.click(); a.removeEventListener('click',stop); return [went,document.getElementById('order').hidden?'':document.getElementById('order').textContent.slice(0,20)]; },n);
await page.evaluate(()=>[1,2,3].forEach(n=>localStorage.removeItem('df.join.step'+n))); await page.reload({waitUntil:'load'});
expect('step 2 before step 1 is stopped once, with a reason',await pressStep(2),[false,'Please press 1 first']);
expect('a second press goes through',await pressStep(2),[true,'']);
await page.evaluate(()=>[1,2,3].forEach(n=>localStorage.removeItem('df.join.step'+n))); await page.reload({waitUntil:'load'});
expect('in the right order nothing is stopped',[await pressStep(1),await pressStep(2),await pressStep(3)],[[true,''],[true,''],[true,'']]);
await page.evaluate(()=>[2,3].forEach(n=>localStorage.removeItem('df.join.step'+n))); await page.reload({waitUntil:'load'});
expect('step 3 before step 2 is stopped once',await pressStep(3),[false,'Please press 2 first']);
expect('no errors in the page', errors, []);
await browser.close(); server.close();
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
