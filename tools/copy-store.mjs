// Run once with both stores configured, before directing writers to Redis. Run the final copy
// while writers are quiet: separate objects in Blob do not form a single snapshot.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Changed, copyEndpoints } from '../api/_store.js';

const printableName = (name) => JSON.stringify(name).replace(/[\u007f-\uffff]/g,
  (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export async function copyStore(log = console.log) {
  const { names, source, destination } = copyEndpoints();
  let copied = 0, matched = 0, current = null;
  let step = 'list source names';
  try {
    for await (const name of names) {
      current = name;
      step = 'read source text';
      const original = await source.read(name);
      if (!original) throw new Error();
      step = 'create destination object';
      let existed = false;
      try { await destination.write(name, original.text, { fresh: true }); }
      catch (e) { if (!(e instanceof Changed)) throw e; existed = true; }
      step = 'verify destination text';
      if ((await destination.read(name))?.text !== original.text) throw new Error();
      step = 'verify source version';
      if ((await source.read(name))?.tag !== original.tag) throw new Error();
      if (existed) matched++; else copied++;
      log(printableName(name));
      current = null;
      step = 'list source names';
    }
  } catch {
    // Provider errors can include the command or submitted value. Keep them out of copy logs.
    const at = current === null ? '' : ' for ' + printableName(current);
    throw new Error('Copy stopped at ' + step + at + '. Verified before stopping: ' + (copied + matched) + '.');
  }
  log('Verified ' + (copied + matched) + ' objects (' + copied + ' copied, ' + matched + ' already matched).');
  return { copied, matched };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await copyStore(); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
