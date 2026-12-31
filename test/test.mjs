// Offline end-to-end test: spawns the stdio server on test/fixture (a tiny
// star-astrolab-shaped checkout) and checks every tool.
// `npm run test:live` additionally runs a smoke test against the live site.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseTaskRankings, normaliseRepoRef, assessRisk, stem, terms, parseManifest, githubRepoFromUrl, TOOLS } from '../src/tools.mjs';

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
// A reason must belong to its own pick: these cells are from real guides.
const pickOf = (cell) => parseTaskRankings(`| Layer | Pick |\n|---|---|\n| X | ${cell} |\n`)[0]?.picks[0];
const reason = (cell, name, why) => { const p = pickOf(cell); ok(`reason of ${name}: ${why ?? 'none'}`, p?.name === name && p?.why === why, JSON.stringify(p)); };
reason('Zilliz serverless ($4/1M vCU, scale-to-zero) — or `lancedb` embedded ($0)', 'lancedb', 'embedded ($0)');
reason('Voyage voyage-4-lite / Jina v3 ($0.02/1M) — or local `bge` ($0)', 'bge', '($0)');
reason('`lancedb` / Chroma (embedded, $0)', 'lancedb', undefined);
reason('**Windows Terminal + WSL** — WSL is the platform', 'Windows Terminal + WSL', 'WSL is the platform');
reason('**$0 / mo**', '$0 / mo', undefined);
reason('`foo/bar`: fast', 'foo/bar', 'fast');
reason('**`foo/bar`** — fast', 'foo/bar', 'fast');
reason('shrink it; move detail into `foo/skills`-style skills', 'foo/skills', 'shrink it; move detail into foo/skills-style skills');
reason('tmux `send-keys` — is the stable backend', 'send-keys', 'tmux send-keys — is the stable backend');
reason('`foo/bar` + your own policy', 'foo/bar', '+ your own policy');
ok('"Start with" tables count', parseTaskRankings('| If you want… | Start with | Why |\n|---|---|---|\n| RAG | `a/b` or `c/d` | ok |\n')[0]?.picks.length === 2);

{
  // A repo that IS a vector database beats one that merely uses one (and tags it).
  const search = TOOLS.find((t) => t.name === 'search_repos');
  const mk = (full_name, stars, topics, description) => ({ full_name, stars, topics, description, lifecycle: 'Hot', health: 80, language: 'X', guides: [] });
  const idx = { repos: [
    mk('tickernelz/opencode-mem', 1920, ['memory', 'vector-database'], 'OpenCode plugin that gives coding agents persistent memory using local vector database'),
    mk('alibaba/zvec', 16322, ['rag', 'hnsw'], 'A lightweight, lightning-fast, in-process vector database'),
  ] };
  const top = search.run(idx, null, { query: 'vector database' }).results[0]?.full_name;
  ok('search_repos: "is a X" beats "uses X"', top === 'alibaba/zvec', top);
}

{
  // Teaching material: a finished lecture is fine to learn from, and still a bad dependency.
  const tool = (name) => TOOLS.find((t) => t.name === name);
  const mk = (full_name, over) => ({ full_name, stars: 100, topics: [], description: 'x', language: 'Python', health: 60, bus_factor: 2, days_since_push: 5, license: 'MIT', archived: false, lifecycle: 'Mature', related: [], guides: ['learn'], ...over });
  const quiet = { lifecycle: 'Abandoned', health: 3, days_since_push: 800 };
  const picks = [{ name: 'a/lecture' }, { name: 'a/api-course' }, { name: 'a/no-license' }, { name: 'a/unlisted' }];
  const idx = {
    repos: [mk('a/lecture', quiet), mk('a/api-course', quiet), mk('a/no-license', { license: null }), mk('a/unlisted', quiet)],
    guides: [
      { slug: 'learn', title: 'Learn', summary: '', url: 'u', learning: { 'a/lecture': 'finished', 'a/api-course': 'evolving', 'a/no-license': 'evolving' } },
      { slug: 'tools', title: 'Tools', summary: '', url: 'u' },
    ],
    tasks: [{ guide: 'learn', section: 's', task: 'understand tokenizers', picks }, { guide: 'tools', section: 's', task: 'deploy gateways', picks }],
  };
  const risks = async (task) => (await tool('find_tool').run(idx, null, { task })).rankings[0].picks.map((p) => p.risk).join();
  const learn = await risks('understand tokenizers');
  ok('find_tool: learning guide judges teaching material', learn === 'ok,caution,ok,avoid', learn);
  const asTool = await risks('deploy gateways');
  ok('find_tool: same repos stay strict in a tool guide', asTool === 'avoid,avoid,caution,avoid', asTool);
  const g = await tool('get_repo').run(idx, null, { full_name: 'a/lecture' });
  ok('get_repo: both verdicts', g.risk.verdict === 'avoid' && g.as_learning_material?.verdict === 'ok' && /finished/i.test(g.as_learning_material.note));
  ok('get_repo: no learning verdict for other repos', !('as_learning_material' in await tool('get_repo').run(idx, null, { full_name: 'a/unlisted' })));
  const d = await tool('check_dependencies').run(idx, null, { repos: ['a/lecture'] }, {});
  ok('check_dependencies: stays strict', d.results[0].status === 'avoid', d.results[0].status);
}

{
  // Rankings only know the collection. Agents padded shortlists with repos that do another job
  // (eval/RESULTS.md), so every ranked answer has to say it is not the whole field.
  const find = TOOLS.find((t) => t.name === 'find_tool');
  const idx = { repos: [], guides: [{ slug: 'g', title: 'G', summary: '', url: 'u' }], tasks: [{ guide: 'g', section: 's', task: 'deploy gateways', picks: [{ name: 'a/b' }] }] };
  const hit = await find.run(idx, null, { task: 'deploy gateways' });
  ok('find_tool: ranked answers say the list is open', /not scored/i.test(hit.scope || '') && Object.keys(hit).indexOf('scope') < Object.keys(hit).indexOf('rankings'));
  const miss = await find.run(idx, null, { task: 'quantum circuits' });
  ok('find_tool: no match sends the agent to its own knowledge', !miss.scope && /own knowledge/i.test(miss.hint));
}

ok('word forms share a stem', stem('tune') === stem('tuning') && stem('orchestrate') === stem('orchestration') && stem('extract') === stem('extraction'));
ok('abbreviations match their long form', terms('speech recognition').has('stt') && terms('On-device STT').has('stt'));
const healthy = { lifecycle: 'Hot', health: 80, bus_factor: 1, days_since_push: 2, license: 'MIT' };
ok('bus factor 1 is a note, not a verdict', assessRisk(healthy).verdict === 'ok' && assessRisk(healthy).notes.length === 1);
ok('declining is still caution', assessRisk({ ...healthy, lifecycle: 'Declining' }).verdict === 'caution');

console.log('== Dependencies: manifests and registries (fake network) ==');
const pj = parseManifest(JSON.stringify({ dependencies: { 'react-dom': '^19' }, devDependencies: { '@vitejs/plugin-react': '^6' } }));
ok('package.json → npm names', pj.ecosystem === 'npm' && pj.names.join() === 'react-dom,@vitejs/plugin-react');
const rq = parseManifest('# c\nrequests>=2\nPyYAML==6.0  # pinned\n-r other.txt\nhttpx[http2]\n');
ok('requirements.txt → names', rq.ecosystem === 'pypi' && rq.names.join() === 'requests,PyYAML,httpx', rq.names.join());
const pp = parseManifest('[project]\ndependencies = [\n  "fastapi>=0.1",\n  "httpx[http2]",\n]\n[tool.poetry.dependencies]\npython = "^3.11"\nqdrant-client = "^1"\n');
ok('pyproject.toml → names, extras kept intact', pp.names.join() === 'fastapi,httpx,qdrant-client', pp.names.join());
ok('repo from npm URL forms', githubRepoFromUrl('git+https://github.com/react/react.git') === 'react/react' && githubRepoFromUrl('github:a/b') === 'a/b');

const fixtureIndex = JSON.parse(readFileSync(join(root, 'test/fixture/public/data/agent-index.json'), 'utf8'));
const REG = {
  'https://registry.npmjs.org/docling-js/latest': { name: 'docling-js', version: '1.0.0', repository: { url: 'git+https://github.com/docling-project/docling.git' } },
  'https://registry.npmjs.org/old-thing/latest': { name: 'old-thing', version: '0.1.0', repository: 'github:someone/old-thing', deprecated: 'use new-thing' },
  'https://registry.npmjs.org/@scope%2Fpkg/latest': { name: '@scope/pkg', version: '2.0.0', repository: { url: 'https://github.com/scope/pkg' } },
  'https://registry.npmjs.org/twice/latest': { name: 'twice', version: '1.0.0', repository: 'github:js/twice' },
  'https://pypi.org/pypi/twice/json': { info: { name: 'twice', version: '1', project_urls: { Source: 'https://github.com/py/twice' } }, urls: [] },
  'https://pypi.org/pypi/qdrant-client/json': { info: { name: 'qdrant-client', version: '1', project_urls: { Source: 'https://github.com/qdrant/qdrant' } }, urls: [{ upload_time: '2026-11-01T00:00:00' }] },
  'https://pypi.org/pypi/dusty/json': { info: { name: 'dusty', version: '0.9', home_page: 'https://github.com/x/dusty', classifiers: [] }, urls: [{ upload_time: '2015-06-02T09:12:36' }] },
  'https://pypi.org/pypi/sleepy/json': { info: { name: 'sleepy', version: '1', classifiers: ['Development Status :: 7 - Inactive'] }, urls: [] },
};
const seen = [];
const fakeFetch = async (url) => {
  seen.push(url);
  if (url.startsWith('https://registry.npmjs.org/boom')) throw new Error('network down');
  const body = REG[url];
  return { ok: !!body, status: body ? 200 : 404, json: async () => body };
};
const deps = TOOLS.find((t) => t.name === 'check_dependencies');
const run = (args) => deps.run(fixtureIndex, null, args, { fetch: fakeFetch });
const byQuery = (r) => Object.fromEntries(r.results.map((x) => [x.query, x]));

let r = byQuery(await run({ repos: ['docling-js', 'old-thing', '@scope/pkg', 'qdrant/qdrant', 'twice', 'nope-404', 'boom'], ecosystem: undefined }));
ok('npm name → curated repo', r['docling-js'].full_name === 'docling-project/docling' && r['docling-js'].registry?.ecosystem === 'npm');
ok('deprecated on npm → avoid', r['old-thing'].status === 'avoid' && r['old-thing'].curated === false);
ok('scoped package → npm, not owner/repo', r['@scope/pkg'].full_name === 'scope/pkg' && r['@scope/pkg'].registry?.ecosystem === 'npm', JSON.stringify(r['@scope/pkg']));
ok('owner/repo stays a repo (no registry call)', r['qdrant/qdrant'].status === 'ok' && !seen.some((u) => u.includes('qdrant%2F')));
ok('on npm and PyPI, neither curated → ambiguous', r.twice.status === 'ambiguous' && r.twice.candidates.length === 2);
ok('unknown everywhere → not_in_collection', r['nope-404'].status === 'not_in_collection');
ok('network failure → not_checked, call still succeeds', r.boom.status === 'not_checked', JSON.stringify(r.boom));

const m = await run({ manifest: 'qdrant-client>=1\ndusty\nsleepy\n' });
r = byQuery(m);
ok('manifest sets the ecosystem', m.manifest?.ecosystem === 'pypi' && r['qdrant-client'].full_name === 'qdrant/qdrant');
ok('no release in 2 years → caution', r.dusty.status === 'caution' && /no release/.test(r.dusty.flags[0]));
ok('PyPI "Inactive" → avoid', r.sleepy.status === 'avoid');
ok('no GitHub call without a token', !seen.some((u) => u.includes('api.github.com')));
ok('versions are ignored in names', byQuery(await run({ repos: ['npm:docling-js@1.2.3'] }))['npm:docling-js@1.2.3'].full_name === 'docling-project/docling');
let threw = '';
try { await run({ repos: 'qdrant/qdrant' }); } catch (e) { threw = e.message; }
ok('repos as a string → clear error', /array/.test(threw));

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
