import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCollection } from '../tools/build-collection.mjs';
import { readEquation } from '../api/_check.js';

const root=await mkdtemp(join(tmpdir(),'df-collection-')), input=join(root,'collection.json');
const results=join(root,'results'), out=join(root,'out'), stem='collection-2026-12-29-r2.json';
await mkdir(results);
const catalog=await readFile(new URL('../exercises.json',import.meta.url),'utf8');
const manifest=JSON.parse(catalog);
const items=manifest.items.filter(row=>!(row.order>1));
assert.equal(items.length,87);
const legacyList=items.length===manifest.items.length ? catalog : JSON.stringify({version:'old',items});
await writeFile(join(root,'exercises.json'),legacyList);
// Deliberately noncanonical JSON: object spacing, escapes and CRLF must survive.
const rawRows=items.map(row=>'{ "id" : '+JSON.stringify(row.id)+', "equation" : '+JSON.stringify(row.eq)+', "solution":{"notes":"\\u0061 ] }"}}');
await writeFile(input,'[\r\n'+rawRows.join(',\r\n')+'\r\n]\r\n');
const candidates=JSON.parse(await readFile(new URL('../tools/higher-order-exercises.json',import.meta.url)));
assert.equal(candidates.length,48);
assert.equal(new Set(candidates.map(c=>c.eq)).size,48);
for(const c of candidates) {
  const ode=readEquation(c.eq);
  assert.ok(ode.ok && ode.order>=2 && !Object.keys(ode.constants).length);
  assert.equal(ode.conditions.length,c.eq.split(',').length-1);
}
console.log('ok   48 unique, fully assigned equations and every typed condition');
function result(equation,formula) {
  return {status:'done',by:'astra',model:'fixture-model',effort:'fixture-effort',second:{result:'approved'},
    second_model:'fixture-checker',equation,solution:{has_closed_form:true,general_solution:{y_of_x_and_C:formula},singular_solutions:[]}};
}
const a=result(candidates[0].eq,'C1*exp(-3*x)+C2*exp(-4*x)');
const b=result(candidates[1].eq,'C1*exp(5*x)+C2*exp(-3*x)');
const put=(file,record)=>writeFile(join(results,file+'.json'),JSON.stringify(record));
await put('01',b);
await put('02',{...a,equation:"y'' + 7*y' + 12*y = 0"});
await put('03',{...a,status:'failed'});
await put('04',{...result(candidates[2].eq,'C1+C2*x'),verified:true});
await put('05',{...a,equation:a.equation+',y(0)=0'});
await put('06',{...a,by:'collection'});
await put('06b',{...a,effort:'held',check:{status:'unverified'}});
assert.deepEqual(await buildCollection(input,results,out),{original:87,added:2,skipped:46});
const plain=await readFile(join(out,stem)), compressed=await readFile(join(out,stem+'.gz'));
assert.deepEqual(gunzipSync(compressed),plain);
assert.ok(plain.toString().includes(rawRows.join(',\r\n')));
const pub=await readFile(join(out,'exercises.json'),'utf8');
const oldArray=legacyList.slice(legacyList.indexOf('[')+1,legacyList.lastIndexOf(']')).trimEnd();
assert.ok(pub.includes(oldArray));
const rows=JSON.parse(plain), meta=JSON.parse(pub);
assert.deepEqual(meta.items.slice(0,87),items);
assert.deepEqual(rows.slice(87).map(r=>[r.id,r.equation,r.by,r.model,r.effort,r.second_model]),[
  ['h001',a.equation,a.by,a.model,a.effort,a.second_model],['h002',b.equation,b.by,b.model,b.effort,b.second_model]]);
assert.deepEqual(meta.items.slice(87).map(r=>[r.id,r.eq,r.order,r.kinds]),[['h001',a.equation,2,candidates[0].kinds],['h002',b.equation,2,candidates[1].kinds]]);
console.log('ok   private and public rows byte-preserved, verified additions in curriculum order, gzip round trip');
const cli=fileURLToPath(new URL('../tools/build-collection.mjs',import.meta.url));
await writeFile(join(root,'exercises.json'),pub);
assert.match(execFileSync(process.execPath,[cli,input,results,out],{encoding:'utf8',windowsHide:true}),/Verified additions: 2/);
assert.deepEqual(await readFile(join(out,stem+'.gz')),compressed);
await put('07',{...a,effort:'different'});
await assert.rejects(buildCollection(input,results,out),/Two different verified results/);
assert.deepEqual(await readFile(join(out,'exercises.json'),'utf8'),pub);
console.log('ok   repeatable edition, conflicting evidence leaves the original outputs intact');
