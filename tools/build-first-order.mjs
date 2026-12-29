// node tools/build-first-order.mjs <r2 collection.json> <private authored rows.json> <output folder>
import {readFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {checkOnServer, readEquation} from '../api/_check.js';
import {appendRows, publish} from './build-collection.mjs';

const edition='2026-12-29-r3';
const parse=text=>JSON.parse(text.replace(/^\uFEFF/,''));

export async function buildFirstOrder(oldFile, authoredFile, output) {
  const [original,index,authored]=await Promise.all([
    readFile(oldFile,'utf8'),readFile(join(dirname(oldFile),'exercises.json'),'utf8'),readFile(authoredFile,'utf8')
  ]);
  const old=parse(original), manifest=parse(index), additions=parse(authored);
  const ids=old.map(row=>row.id);
  if(manifest.version!=='2026-12-29-r2' || old.length!==135 || new Set(ids).size!==old.length ||
     JSON.stringify(ids)!==JSON.stringify(manifest.items.map(row=>row.id))) throw Error('Expected the matching r2 collection and index.');
  const used=new Set(ids), expected=[];
  for(let n=88;expected.length<29;n++){
    const id='a'+String(n).padStart(3,'0');
    if(!used.has(id)) expected.push(id);
  }
  expected.push(...Array.from({length:20},(_,i)=>'b'+String(i+1).padStart(3,'0')));
  if(expected.some(id=>used.has(id))) throw Error('An r3 ID already belongs to the base.');
  if(JSON.stringify(additions.map(r=>r.id))!==JSON.stringify(expected)) throw Error('Missing, duplicate or unordered r3 IDs.');
  const rows=[],items=[];
  for (const {id,eq,draw,kinds,solution,by,model,effort,tex:short} of additions) {
    const ode=readEquation(eq), native=draw || eq.split(',')[0], field=readEquation(native);
    if(!ode.ok || ode.order!==1 || !ode.key() || Object.keys(ode.constants).length ||
       !field.ok || field.order!==1 || field.initial.length || Object.keys(field.constants).length ||
       !kinds?.length || !solution?.steps?.length ||
       !solution.check_substitution?.length || !solution.check_numeric?.length) throw Error(id+' has incomplete data.');
    const verdict=checkOnServer(eq,solution,[]);
    if(verdict.status!=='verified') throw Error(id+' '+verdict.status+' '+verdict.why);
    const key=ode.key(), originalAI=id.startsWith('b');
    if(originalAI && (!['astra','claude'].includes(by) || !model || !effort)) throw Error(id+' has no author metadata.');
    rows.push({id,equation:eq,key,...(originalAI && {by,model,effort,second:null}),solution});
    const cond=ode.initial.map(([x,y])=>'y('+x+')='+y).join(',\\;');
    const tex=short || solution.equation_latex.replace(/,\\quad y\(-?\d+\)=.*$/,'');
    items.push({id,eq,tex,kinds,...(cond && {cond}),...(native!==eq && {draw:native}),key});
  }
  const collection=Buffer.from(appendRows(original,old.length,rows));
  const updated=appendRows(index,manifest.items.length,items).replace(/("version"\s*:\s*)"[^"]*"/,'$1"'+edition+'"');
  const pub=parse(updated);
  if(pub.version!==edition || JSON.stringify(pub.items)!==JSON.stringify([...manifest.items,...items])) throw Error('Unexpected index layout.');
  const filename='collection-'+edition+'.json';
  await publish(output,new Map([[filename,collection],[filename+'.gz',gzipSync(collection,{level:9})],['exercises.json',Buffer.from(updated)]]));
  return {preserved:old.length,added:rows.length,total:old.length+rows.length};
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.length!==5)throw Error('Pass r2 collection, private authored rows and output folder.');
  console.log(await buildFirstOrder(...process.argv.slice(2)));
}
