// Offline end-to-end test: spawns the stdio server on test/fixture (a tiny
// star-astrolab-shaped checkout) and checks every tool.
// `npm run test:live` additionally runs a smoke test against the live site.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseTaskRankings, normaliseRepoRef, assessRisk, stem, terms } from '../src/tools.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = process.argv.includes('--live');

let pass = 0;
let fail = 0;
function ok(label, cond, detail = '') {
  if (cond) { console.log(`  ✓ ${label}${detail ? ' — ' + detail : ''}`); pass += 1; }
  else { console.error(`  ✗ ${label}${detail ? ' — ' + detail : ''}`); fail += 1; }
}

console.log('== Unit ==');
ok('normalise URL', normaliseRepoRef('https://github.com/qdrant/qdrant.git') === 'qdrant/qdrant');
ok('normalise deep URL', normaliseRepoRef('https://github.com/a/b/tree/main/x?y=1') === 'a/b');
const rows = parseTaskRankings('| Task | 🥇 First pick | 🥈 Second |\n|---|---|---|\n| **Do X** | `foo/bar`: fast | [baz/qux](https://x) |\n');
ok('parses picks incl. links', rows[0]?.picks.map((p) => p.name).join(',') === 'foo/bar,baz/qux', JSON.stringify(rows));
ok('"Start with" tables count', parseTaskRankings('| If you want… | Start with | Why |\n|---|---|---|\n| RAG | `a/b` or `c/d` | ok |\n')[0]?.picks.length === 2);

ok('word forms share a stem', stem('tune') === stem('tuning') && stem('orchestrate') === stem('orchestration') && stem('extract') === stem('extraction'));
ok('abbreviations match their long form', terms('speech recognition').has('stt') && terms('On-device STT').has('stt'));
const healthy = { lifecycle: 'Hot', health: 80, bus_factor: 1, days_since_push: 2, license: 'MIT' };
ok('bus factor 1 is a note, not a verdict', assessRisk(healthy).verdict === 'ok' && assessRisk(healthy).notes.length === 1);
ok('declining is still caution', assessRisk({ ...healthy, lifecycle: 'Declining' }).verdict === 'caution');

function session(env) {
  const child = spawn(process.execPath, [join(root, 'bin/astrolab-mcp.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  const pending = new Map();
  createInterface({ input: child.stdout }).on('line', (l) => {
    const m = JSON.parse(l);
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  });
  let id = 1;
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const n = id++;
      pending.set(n, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
      setTimeout(() => reject(new Error(`timeout: ${method}`)), 30_000).unref();
    });
  const call = async (name, args) => {
    const r = await rpc('tools/call', { name, arguments: args });
    const text = r.result?.content?.[0]?.text ?? '';
    let data = null;
    try { data = JSON.parse(text); } catch { /* markdown */ }
    return { isError: r.result?.isError, text, data };
  };
  return { rpc, call, close: () => child.kill() };
}

console.log('== stdio, fixture checkout ==');
const s = session({ ASTROLAB_DIR: join(root, 'test/fixture') });
try {
  const init = await s.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  ok('initialize', init.result?.protocolVersion === '2025-06-18' && init.result.serverInfo.name === 'astrolab');
  const list = await s.rpc('tools/list', {});
  ok('six read-only tools', list.result.tools.length === 6 && list.result.tools.every((t) => t.annotations.readOnlyHint));

  const f = await s.call('find_tool', { task: 'extract tables from PDF' });
  const first = f.data?.rankings?.[0]?.picks?.[0];
  ok('find_tool ranks and enriches', first?.full_name === 'docling-project/docling' && first.health != null, JSON.stringify(first));

  const off = await s.call('find_tool', { task: 'plan a wedding' });
  ok('off-topic: no picks, but the guide list', off.data?.rankings.length === 0 && off.data.all_guides?.['demo-guide'] != null);

  const d = await s.call('check_dependencies', { repos: ['langchain', 'https://github.com/qdrant/qdrant', 'ORB-HD/deface', 'nobody/nothing'] });
  const st = d.data?.results?.map((r) => r.status);
  ok('check_dependencies verdicts', st?.[1] === 'ok' && st?.[2] === 'avoid' && st?.[3] === 'not_in_collection', st?.join(','));
  ok('bare name resolves when one repo dominates', d.data?.results?.[0]?.assumed_from_bare_name === true);

  const g = await s.call('get_repo', { full_name: 'docling' });
  ok('get_repo', g.data?.found && g.data.guides?.[0]?.slug === 'demo-guide');
  const q = await s.call('search_repos', { query: 'vector', limit: 3 });
  ok('search_repos', q.data?.results?.[0]?.full_name === 'qdrant/qdrant', q.data?.results?.map((r) => r.full_name).join(','));

  const outline = await s.call('get_guide', { slug: 'demo-guide' });
  ok('get_guide outline', /Sections/.test(outline.text) && /Task rankings/.test(outline.text));
  const sec = await s.call('get_guide', { slug: 'demo-guide', section: 'maintenance' });
  ok('get_guide section', /Check health/.test(sec.text));
  ok('get_guide rejects unknown slug', (await s.call('get_guide', { slug: '../x' })).isError === true);
} catch (e) {
  ok('fixture session', false, e.message);
} finally {
  s.close();
}

if (LIVE) {
  console.log('== stdio, live site ==');
  const l = session({ ASTROLAB_DIR: '', ASTROLAB_CACHE_DIR: mkdtempSync(join(tmpdir(), 'astrolab-mcp-')) });
  try {
    const d = await l.call('check_dependencies', { repos: ['qdrant/qdrant'] });
    ok('live index loads', d.data?.results?.[0]?.status != null, JSON.stringify(d.data?.summary));
    const lg = await l.call('list_guides', {});
    const slug = lg.data?.guides?.[0]?.slug;
    const gd = await l.call('get_guide', { slug });
    ok('live guide fetch', /Sections/.test(gd.text), slug);
  } catch (e) {
    ok('live session', false, e.message);
  } finally {
    l.close();
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
