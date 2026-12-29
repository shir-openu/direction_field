// node tools/build-collection.mjs <old collection.json> <result directory> <output directory>
import { link, mkdir, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { checkOnServer, nameOfQuestion, readEquation } from '../api/_check.js';

const edition = '2026-12-29-r2';
const candidatesFile = new URL('./higher-order-exercises.json', import.meta.url);
const previousList = new URL('../exercises.json', import.meta.url);
const parse = text => JSON.parse(text.replace(/^\uFEFF/, ''));

export function publicRow({eq, kinds}, id) {
  const ode = readEquation(eq);
  if (!ode.ok || ode.order < 2) throw new Error('Unreadable higher-order exercise: ' + eq);
  const cond = eq.split(',').slice(1).map(s => s.trim().replace(/\bpi\b/g, '\\pi')).join(',\\;');
  return {id, eq, tex:ode.tex, kinds, order:ode.order, ...(cond && {cond}), key:ode.key()};
}

// Both source formats end their row array with the last closing bracket. Splice
// at its boundary so every old row retains its original whitespace and escapes.
function appendRows(text, oldCount, rows) {
  if (!rows.length) return text;
  const end = text.lastIndexOf(']'), before = text.slice(0,end).trimEnd();
  return before + (oldCount ? ',\n' : '\n') + rows.map(row => JSON.stringify(row)).join(',\n') + text.slice(before.length);
}

async function optionalRead(path) {
  try { return await readFile(path); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

// Publish the manifest last. An identical retry can finish interrupted output;
// two builders cannot replace each other's versioned files.
async function publish(folder, outputs) {
  await mkdir(folder, {recursive:true});
  for (const [name, bytes] of outputs) {
    const existing = await optionalRead(join(folder,name));
    if (existing && !existing.equals(bytes)) throw new Error('Output already differs: ' + name);
  }
  const stage = await mkdtemp(join(folder,'.collection-'));
  try {
    for (const [name, bytes] of outputs) {
      const prepared=join(stage,name), destination=join(folder,name);
      await writeFile(prepared,bytes);
      try { await link(prepared,destination); }
      catch (e) {
        if (e.code !== 'EEXIST' || !(await readFile(destination)).equals(bytes)) throw e;
      }
    }
  } finally {
    for (const name of outputs.keys()) {
      try { await unlink(join(stage,name)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    await rmdir(stage);
  }
}

export async function buildCollection(oldFile, results, output) {
  const original = await readFile(oldFile,'utf8'), old = parse(original);
  const listBytes = await optionalRead(join(dirname(oldFile),'exercises.json')) ?? await readFile(previousList);
  const listText=listBytes.toString('utf8'), list=parse(listText);
  const candidates=parse(await readFile(candidatesFile,'utf8'));
  const oldIds=new Set(old.map(e=>e.id)), publicIds=new Set(list.items.map(e=>e.id));
  if (oldIds.size!==old.length || publicIds.size!==list.items.length || old.length!==list.items.length ||
      old.some(e=>!publicIds.has(e.id) || /^h\d+$/.test(e.id))) throw new Error('The original collection and first-order index must contain the same unique IDs.');
  const selected = new Map(candidates.map(row=>[nameOfQuestion(row.eq),row]));
  const accepted = new Map();
  for (const file of (await readdir(results,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    if (!file.isFile() || !file.name.endsWith('.json')) continue;
    const r=parse(await readFile(join(results,file.name),'utf8'));
    if (r?.status!=='done' || typeof r.equation!=='string' || !r.solution) continue;
    const item=selected.get(nameOfQuestion(r.equation));
    if (!item || !['astra','claude'].includes(r.by) || typeof r.model!=='string' || !r.model || typeof r.effort!=='string') continue;
    if (checkOnServer(item.eq,r.solution,[]).status!=='verified') continue;
    const entry={equation:item.eq, by:r.by, model:r.model, effort:r.effort, second:r.second ?? null,
      ...(r.second_model && {second_model:r.second_model}), ...(r.first_model && {first_model:r.first_model}), solution:r.solution};
    const prior=accepted.get(item.eq);
    if (prior && JSON.stringify(prior)!==JSON.stringify(entry)) throw new Error('Two different verified results for ' + item.eq);
    accepted.set(item.eq,entry);
  }
  const newRows=[], newItems=[];
  for (const item of candidates) {
    if (!accepted.has(item.eq)) continue;
    const id='h'+String(newRows.length+1).padStart(3,'0');
    newRows.push({id,...accepted.get(item.eq)});
    newItems.push(publicRow(item,id));
  }
  const collection=Buffer.from(appendRows(original,old.length,newRows));
  const index=appendRows(listText,list.items.length,newItems).replace(/("version"\s*:\s*)"[^"]*"/, '$1"'+edition+'"');
  const merged=parse(index);
  if (merged.version!==edition || JSON.stringify(merged.items)!==JSON.stringify([...list.items,...newItems])) throw new Error('Unexpected public index layout.');
  const name='collection-'+edition+'.json';
  await publish(output,new Map([[name,collection],[name+'.gz',gzipSync(collection,{level:9})],['exercises.json',Buffer.from(index)]]));
  return {original:old.length, added:newRows.length, skipped:candidates.length-newRows.length};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length!==5) throw new Error('Usage: node tools/build-collection.mjs <old collection.json> <results folder> <out folder>');
    const {original,added,skipped}=await buildCollection(...process.argv.slice(2));
    console.log('Original rows: '+original+'. Verified additions: '+added+'. Missing or unverified: '+skipped+'.');
  } catch (e) { console.error(e.message.replace(/[^\x20-\x7e]/g,'?')); process.exitCode=1; }
}
