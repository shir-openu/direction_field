// node test/make-preview.mjs <folder> [more-samples.json]
// Writes a copy of the page that can be opened straight from the disk and answers its own
// API calls from samples - for LOOKING at the full-solution dialog before the API has a key.
// Nothing is sent anywhere, and the visit counter is left out.
//
// What is real in the preview: the page, the dialog, the wait, and the numeric check.
// What is not: the solutions. Without a second argument they are the fixtures of
// test/make-fixtures.mjs, written by hand, and the page says so in a strip at the top and in
// the dialog's last line.
//
// With more-samples.json - a list of { equation, label, payload }, payload being what the
// API answers when a solution is done - those samples come first, followed by the one
// hand-written sample that is wrong on purpose. Used on 2026-12-28 for solutions the real
// model wrote in a rehearsal; each payload's "model" says where its solution came from, and
// that is what the dialog's last line prints. The file is then named ..._PREVIEW_REAL_GPT.html.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'test', 'preview'));
mkdirSync(OUT, { recursive: true });

const sample = (file) => {
  const s = JSON.parse(readFileSync(path.join(ROOT, 'test', file), 'utf8'));
  s.model = 'nobody: this is a SAMPLE written by hand for the preview';
  s.effort = '';
  return s;
};
const WRONG = { equation: 'y + x', label: 'y + x   (the sample answer is WRONG on purpose: see the warning)', payload: sample('fixture_wrong_formula.json') };
const MORE = process.argv[3] ? JSON.parse(readFileSync(path.resolve(process.argv[3]), 'utf8')) : [];
const SAMPLES = MORE.length ? [...MORE, { ...WRONG, label: 'y + x   (written by hand and WRONG on purpose: see the warning)' }] : [
  { equation: "y' + tan(x)*y = x*sin(2*x)", label: "y' + tan(x)*y = x*sin(2*x)", payload: sample('fixture_linear_tan.json') },
  { equation: 'y^2', label: 'y^2   (has a singular solution)', payload: sample('fixture_singular_y2.json') },
  WRONG,
];
const STRIP = MORE.length
  ? 'PREVIEW on this computer. The solutions marked GPT were written by the real model in a rehearsal on this computer; the last one was written by hand. The numeric check is always the real one. Press an equation, then the gold button:'
  : 'PREVIEW on this computer. The solutions here are SAMPLES written by hand, not by the model - the numeric check is the real one. Press an equation, then the gold button:';
const NAME = MORE.length ? 'DIRECTION_FIELD_FULL_SOLUTION_PREVIEW_REAL_GPT.html' : 'DIRECTION_FIELD_FULL_SOLUTION_PREVIEW.html';

// Runs in the page, before the page's own script.
function preview(SAMPLES, WAIT_MS, STRIP) {
  const squeeze = (s) => String(s).replace(/\s+/g, '');
  let pressed = -1;          // the sample whose button was pressed last: two samples may hold the same equation
  const KEY = 'df.preview.jobs';
  const jobs = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  const realFetch = window.fetch.bind(window);
  const answer = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  window.fetch = function (url, opts) {
    url = String(url);
    if (url.indexOf('https://direction-field.vercel.app/api/') !== 0) return realFetch(url, opts);
    if (opts && opts.method === 'POST') {
      const asked = squeeze(JSON.parse(opts.body).equation);
      const i = pressed >= 0 && squeeze(SAMPLES[pressed].equation) === asked ? pressed : SAMPLES.findIndex((s) => squeeze(s.equation) === asked);
      if (i < 0) return answer(429, { error: 'PREVIEW: there is no model behind this page yet. Press one of the sample equations in the strip at the top, then the gold button.' });
      const all = jobs(), id = 'preview_' + Date.now();
      all[id] = { i, ready: Date.now() + WAIT_MS };
      localStorage.setItem(KEY, JSON.stringify(all));
      return answer(202, { id, status: 'working', model: 'PREVIEW', effort: '' });
    }
    const job = jobs()[new URL(url).searchParams.get('id')];
    if (!job) return answer(200, { status: 'failed', error: 'This solution is no longer available. Please ask for it again.' });
    return answer(200, Date.now() < job.ready ? { status: 'working' } : SAMPLES[job.i].payload);
  };

  document.addEventListener('DOMContentLoaded', () => {
    const strip = document.createElement('div');
    strip.id = 'previewStrip';
    strip.style.cssText = 'position:sticky;top:0;z-index:9000;background:#8324c4;color:#fff;font:14px/1.5 Arial,Helvetica,sans-serif;padding:8px 14px;';
    const line = document.createElement('div');
    line.textContent = STRIP;
    strip.appendChild(line);
    SAMPLES.forEach((s, index) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = s.label;
      b.style.cssText = 'margin:6px 8px 0 0;padding:5px 10px;border:1px solid #fff;border-radius:8px;background:#fff;color:#4a1173;font:13px Arial,Helvetica,sans-serif;cursor:pointer;';
      b.addEventListener('click', () => {
        pressed = index;
        const field = document.getElementById('plain') || document.getElementById('inputRaw');
        field.value = s.equation;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      strip.appendChild(b);
    });
    document.body.insertBefore(strip, document.body.firstChild);
  });
}

let html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const swap = (old, text) => {
  if (html.split(old).length !== 2) throw new Error('expected exactly once in index.html: ' + old.slice(0, 60));
  html = html.replace(old, () => text);
};
// The visit counter must not count a preview.
swap('<script src="https://shir-openu.github.io/beacon.js" defer></script>', '<!-- preview: the visit counter is left out -->');
swap('<title>', '<title>PREVIEW - ');
swap('  <script>\n  (function(){\n    "use strict";',
  '  <script>\n  (' + preview.toString() + ')(' + JSON.stringify(SAMPLES).replace(/</g, '\\u003c') + ', 8000, ' + JSON.stringify(STRIP) + ');\n  </script>\n  <script>\n  (function(){\n    "use strict";');

writeFileSync(path.join(OUT, NAME), html);
for (const f of ['equation-reader.js', 'solution-check.js']) copyFileSync(path.join(ROOT, f), path.join(OUT, f));
console.log('preview written: ' + path.join(OUT, NAME) + '  (' + SAMPLES.length + ' samples)');
