// Astrolab agent tools: pure functions over Astrolab's agent-index.json.
// Source of truth for the tool logic. star-astrolab vendors a copy for its hosted
// /api/mcp (scripts/lib/agent-tools.mjs there): change it here, then copy it over.
// Callers pass the parsed index, a readGuide(slug) -> markdown|null (or a Promise of
// it) and ctx { fetch, githubToken } for check_dependencies' registry lookups, the
// only network I/O here.

const STOP = new Set(
  'a about all also am an and any are as at be been before best but by can could do does each else every find for from get give good has have help how i if in into is it its just let like make me more most my need new no not of off on one only or other our out over pick please quick should so some something such than that the their them then there these they this to too tool tools up use used uses using very want was way we what when where which while who will with without would you your'.split(' '),
);

export function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

// Light suffix stemmer, applied to queries and rows alike:
// tune/tuning → tun, orchestrate/orchestrator → orchestr, extract/extraction → extract.
export function stem(t) {
  if (t.length <= 3 || /[^a-z]/.test(t)) return t;
  let w = t.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
  for (const suffix of ['ation', 'ator', 'ating', 'ated', 'ate', 'ing', 'ed', 'er']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) { w = w.slice(0, -suffix.length); break; }
  }
  return w.replace(/([st])ion$/, '$1').replace(/([bdgklmnprt])\1$/, '$1').replace(/(?<=..)e$/, '');
}

// Different words for the same thing. Each phrase is read as the group's first entry.
const VOCABULARY = [
  ['stt', 'speech to text', 'speech recognition', 'voice recognition', 'asr', 'transcription', 'transcribe', 'transcript', 'transcripts'],
  ['tts', 'text to speech', 'speech synthesis', 'voice synthesis'],
  ['vectordb', 'vector database', 'vector databases', 'vector db', 'vector dbs', 'vector store', 'vector stores'],
  ['finetune', 'fine tune', 'fine tuned', 'fine tuning', 'finetuning', 'lora', 'qlora', 'sft'],
  ['selfhost', 'self host', 'self hosted', 'self hosting', 'on premise', 'on prem'],
  ['pii', 'personal data', 'personal information', 'personally identifiable'],
  ['anonymize', 'anonymise', 'pseudonymize', 'pseudonymise', 'redact', 'deidentify', 'de identify'],
  ['evaluate', 'eval', 'evals'],
  ['kubernetes', 'k8s'],
  ['server', 'vps'],
];
const PHRASES = VOCABULARY.flatMap(([to, ...from]) => from.map((f) => [f, to])).sort((x, y) => y[0].length - x[0].length)
  .map(([f, to]) => [new RegExp(`(?<![a-z0-9])${f}(?![a-z0-9])`, 'g'), ` ${to} `]);

// Text → set of comparable terms.
export function terms(text) {
  let t = stripMd(text).toLowerCase().replace(/[-_/]+/g, ' ');
  for (const [re, to] of PHRASES) t = t.replace(re, to);
  return new Set(tokens(t).map(stem));
}

// Column headers that hold recommended tools: "🥇 First pick", "Pick", "Start with", "Use".
const PICK_HEADER = /pick|🥇|🥈|🥉|^start with|^use$|^recommended|^choose/i;

const stripMd = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
const isBlank = (s) => /^[\s—–\-·]*$/.test(stripMd(s));

// ---- Task-ranking tables ---------------------------------------------------
// Finds every Markdown table with "pick" columns (🥇 First pick | 🥈 Second | …, or
// "Pick") and returns one row per task: { section, task, picks: [{name, why}], note }.
export function parseTaskRankings(md) {
  const lines = md.split('\n');
  const rows = [];
  let section = '';
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = line.match(/^#{2,3}\s+(.*)/);
    if (h) { section = stripMd(h[1]); continue; }
    if (!line.startsWith('|') || !/^\|\s*:?-{2,}/.test(lines[i + 1] || '')) continue;
    const header = cells(line);
    const pickCols = header.map((c, j) => (j > 0 && PICK_HEADER.test(c) ? j : -1)).filter((j) => j >= 0);
    if (!pickCols.length) continue;
    const noteCols = header.map((c, j) => (j > 0 && !pickCols.includes(j) && /why|note|evidence|approach|buys/i.test(c) ? j : -1)).filter((j) => j >= 0);
    i += 2;
    for (; i < lines.length && lines[i].startsWith('|'); i++) {
      const r = cells(lines[i]);
      const task = stripMd(r[0]);
      if (!task) continue;
      const picks = [];
      for (const j of pickCols) {
        if (isBlank(r[j])) continue;
        // <sub>captions</sub> are reasons, not names.
        const cell = r[j]
          .replace(/<sub>(.*?)<\/sub>/gi, ' — $1')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, (_, t) => (/^[\w.-]+\/[\w.-]+$/.test(t.trim()) ? `\`${t.trim()}\`` : t));
        for (const part of cell.split(/<br\s*\/?>|;\s(?=`)/)) {
          const ticks = [...part.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter((x) => !/\s/.test(x));
          if (ticks.length > 1) {
            // "`a` or `b`", "`cognee` + `qdrant`": several picks, no per-pick reason.
            for (const name of ticks) picks.push({ name });
            continue;
          }
          const plain = stripMd(part);
          const name = ticks.length ? ticks[0] : plain.split(/[:—(]/)[0].trim();
          if (!name || name.length > 60 || /^(nothing|none|n\/a)\b/i.test(name)) continue;
          // The reason must be about this pick:
          //   "`x`: fast"                          → what follows the name
          //   "Zilliz ($4) — or `x` embedded"      → the same; the first half is another product
          //   "move detail into `x`-style skills"  → the whole sentence
          const at = ticks.length ? part.indexOf(`\`${name}\``) : 0;
          const before = ticks.length ? stripMd(part.slice(0, at)) : '';
          const after = (ticks.length ? stripMd(part.slice(at + name.length + 2)) : plain.slice(name.length)).replace(/^[\s:—–-]+/, '');
          let why = before && !/\bor\b[^—–;]*$/i.test(before) ? plain : after;
          if (/^(\/|or\b)/i.test(why)) why = ''; // "/ Chroma (embedded, $0)" names an alternative
          picks.push(why ? { name, why } : { name });
        }
      }
      if (!picks.length) continue;
      const note = noteCols.map((j) => stripMd(r[j])).filter((s) => s && !isBlank(s)).join(' ');
      rows.push(note ? { section, task, picks, note } : { section, task, picks });
    }
    i -= 1;
  }
  return rows;
}

// ---- Index helpers ---------------------------------------------------------
const indexCache = new WeakMap();
function lookup(index) {
  let c = indexCache.get(index);
  if (!c) {
    const byName = new Map();
    const byShort = new Map();
    for (const r of index.repos) {
      byName.set(r.full_name.toLowerCase(), r);
      const s = r.full_name.split('/')[1].toLowerCase();
      if (!byShort.has(s)) byShort.set(s, []);
      byShort.get(s).push(r);
    }
    // Most-starred first: a guide's bare "marker" means datalab-to/marker (41k★),
    // not an unrelated tk04/Marker that the same guide also lists.
    for (const list of byShort.values()) list.sort((a, b) => b.stars - a.stars);
    c = { byName, byShort, guides: new Map(index.guides.map((g) => [g.slug, g])) };
    indexCache.set(index, c);
  }
  return c;
}

export function normaliseRepoRef(ref) {
  const path = String(ref || '')
    .trim()
    .replace(/^(git\+)?https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/[#?].*$/, '');
  return path.split('/').filter(Boolean).slice(0, 2).join('/').replace(/\.git$/i, '');
}

// Resolve "owner/name", a GitHub URL, or a bare name. Returns {repo} or {candidates}.
export function resolveRepo(index, ref) {
  const { byName, byShort } = lookup(index);
  const norm = normaliseRepoRef(ref);
  if (norm.includes('/')) {
    const r = byName.get(norm.toLowerCase());
    if (r) return { repo: r };
    const alt = byShort.get(norm.split('/')[1]?.toLowerCase()) || [];
    return { candidates: alt.map((x) => x.full_name) };
  }
  const hits = [...(byShort.get(norm.toLowerCase()) || [])].sort((a, b) => b.stars - a.stars);
  if (hits.length === 1) return { repo: hits[0] };
  // "langchain" → langchain-ai/langchain (10× the stars of the next one): resolve, but say so.
  if (hits.length > 1 && hits[0].stars >= 10 * Math.max(1, hits[1].stars)) {
    return { repo: hits[0], assumed: true, candidates: hits.map((x) => x.full_name) };
  }
  return { candidates: hits.map((x) => x.full_name) };
}

export function assessRisk(r) {
  const flags = [];
  if (r.archived) flags.push(['avoid', 'archived by its owner']);
  if (r.lifecycle === 'Abandoned') flags.push(['avoid', 'lifecycle: Abandoned']);
  if (r.lifecycle === 'Declining') flags.push(['caution', 'lifecycle: Declining']);
  if (r.health != null && r.health < 35) flags.push(['caution', `low health score (${r.health}/100)`]);
  if (r.days_since_push != null && r.days_since_push > 365) flags.push(['caution', `no push for ${r.days_since_push} days`]);
  if (!r.license) flags.push(['caution', 'no license detected']);
  const verdict = flags.some((f) => f[0] === 'avoid') ? 'avoid' : flags.length ? 'caution' : 'ok';
  // True for about three quarters of the collection, so it informs but never decides.
  const notes = r.bus_factor != null && r.bus_factor <= 1 ? ['bus factor 1 (one person does most of the recent work)'] : [];
  return { verdict, flags: flags.map((f) => f[1]), notes };
}

// Courses and from-scratch repos are read, not depended on. A learning guide lists
// them as learning: { "owner/name": "finished" | "evolving" }: finished lectures stay
// good without commits, evolving ones date. Null when the guide doesn't list the repo.
export function assessLearning(guide, r) {
  const kind = guide?.learning?.[r.full_name];
  if (!kind) return null;
  const stale = r.archived || ['Declining', 'Abandoned'].includes(r.lifecycle) || r.days_since_push > 365;
  if (!stale) return { verdict: 'ok', note: 'Teaching material, still maintained.' };
  return kind === 'finished'
    ? { verdict: 'ok', note: 'Finished teaching material: few or no new commits, still good to learn from. Not meant as a dependency.' }
    : { verdict: 'caution', note: 'Teaching material that has gone quiet: the concepts hold, but check APIs, versions and prices.' };
}

const repoUrl = (r) => `https://github.com/${r.full_name}`;

const brief = (r) => ({
  full_name: r.full_name,
  description: r.description,
  stars: r.stars,
  lifecycle: r.lifecycle,
  health: r.health,
  language: r.language,
  url: repoUrl(r),
});

// The part of a description before it says what the repo does or uses.
const HEAD_END = / (?:that|which|using|uses|with|for|via|by|built on|powered by|on top of)\b|[.;(]/;
const descHead = (desc) => desc.split(HEAD_END)[0];

// ---- Tools ------------------------------------------------------------------
function searchRepos(index, { query, lifecycle, language, min_health, limit = 10 }) {
  const q = tokens(query);
  if (!q.length) throw new Error('query needs at least one meaningful word');
  const phrase = q.join(' ');
  const life = lifecycle ? new Set([].concat(lifecycle).map((s) => s.toLowerCase())) : null;
  const scored = [];
  for (const r of index.repos) {
    if (life && !life.has(String(r.lifecycle).toLowerCase())) continue;
    if (language && String(r.language).toLowerCase() !== language.toLowerCase()) continue;
    if (min_health != null && !(r.health >= min_health)) continue;
    const name = r.full_name.toLowerCase();
    const desc = r.description.toLowerCase();
    let score = 0;
    let matched = 0;
    for (const t of q) {
      let s = 0;
      if (name.split('/')[1] === t) s += 8;
      else if (name.includes(t)) s += 5;
      if (r.topics.includes(t)) s += 4;
      else if (r.topics.some((x) => x.includes(t))) s += 2;
      if (desc.includes(t)) s += 1.5;
      if (s) matched += 1;
      score += s;
    }
    if (!score) continue;
    // "A fast vector database" names what the repo is; "a plugin that … using a
    // vector database" only names a dependency. Reward the phrase in the head.
    if (phrase && descHead(desc).includes(phrase)) score += 6;
    const coverage = matched / q.length;
    score = score * coverage * coverage * (1 + 0.08 * Math.log10(r.stars + 1)) + (r.health || 0) / 100;
    scored.push([score, r]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  const n = Math.min(Math.max(1, limit | 0), 50);
  return {
    query,
    total_matches: scored.length,
    results: scored.slice(0, n).map(([, r]) => ({ ...brief(r), topics: r.topics.slice(0, 6), guides: r.guides })),
  };
}

function getRepo(index, { full_name }) {
  const hit = resolveRepo(index, full_name);
  if (!hit.repo) {
    return {
      found: false,
      query: full_name,
      did_you_mean: hit.candidates?.slice(0, 5) || [],
      note: 'Not in the Astrolab collection. That means it has no score here, not that it is bad.',
    };
  }
  const r = hit.repo;
  const { byName, guides } = lookup(index);
  const { related, guides: g, community, ...rest } = r;
  const learning = g.map((slug) => assessLearning(guides.get(slug), r)).find(Boolean);
  return {
    found: true,
    ...(hit.assumed ? { assumed_from_bare_name: true, other_candidates: hit.candidates.slice(1, 4) } : {}),
    ...rest,
    url: repoUrl(r),
    risk: assessRisk(r),
    ...(learning ? { as_learning_material: learning } : {}),
    related: related.map(([name, weight]) => {
      const x = byName.get(name.toLowerCase());
      return { full_name: name, similarity: weight, lifecycle: x?.lifecycle, health: x?.health, stars: x?.stars };
    }),
    guides: g.map((slug) => ({ slug, title: guides.get(slug)?.title, url: guides.get(slug)?.url })),
  };
}

// ---- Package names → repos (npm, PyPI) ----------------------------------------
// The only network I/O in this file. ctx.fetch is injectable for tests. Only
// package names leave the machine; GitHub is called only when ctx.githubToken is set.

const REGISTRY_TIMEOUT_MS = 5000;
const DEADLINE_MS = 10_000; // the hosted function stops at 15 s
const CONCURRENCY = 8;
const CACHE_MS = 6 * 3600_000;
const STALE_RELEASE_DAYS = 730;
const STALE_PUSH_DAYS = 365;
const pkgCache = new Map();

export function githubRepoFromUrl(url) {
  const s = String(url || '').trim();
  const m = s.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?]|$)/i) || s.match(/^github:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i);
  return m ? `${m[1]}/${m[2]}` : null;
}

const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : null);
const pypiName = (n) => n.toLowerCase().replace(/[-_.]+/g, '-');

async function getJson(ctx, url, headers = {}) {
  const left = ctx.deadline - Date.now();
  if (left <= 0) throw new Error('time budget used up');
  const res = await ctx.fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(Math.min(REGISTRY_TIMEOUT_MS, left)) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

async function lookupNpm(ctx, name) {
  const doc = await getJson(ctx, `https://registry.npmjs.org/${name.startsWith('@') ? '@' + encodeURIComponent(name.slice(1)) : encodeURIComponent(name)}/latest`);
  if (!doc) return null;
  const repoUrl = typeof doc.repository === 'string' ? doc.repository : doc.repository?.url;
  return {
    ecosystem: 'npm',
    package: doc.name || name,
    version: doc.version,
    repo: githubRepoFromUrl(repoUrl) || (/^[\w.-]+\/[\w.-]+$/.test(repoUrl || '') ? repoUrl : null),
    ...(doc.deprecated ? { deprecated: String(doc.deprecated).slice(0, 200) } : {}),
  };
}

async function lookupPypi(ctx, name) {
  const doc = await getJson(ctx, `https://pypi.org/pypi/${encodeURIComponent(pypiName(name))}/json`);
  if (!doc) return null;
  const info = doc.info || {};
  const urls = Object.entries(info.project_urls || {});
  const preferred = urls.filter(([k]) => /source|repo|code|github/i.test(k)).concat(urls, [['home', info.home_page]]);
  const repo = preferred.map(([, u]) => githubRepoFromUrl(u)).find(Boolean) || null;
  const uploads = (doc.urls || []).map((u) => u.upload_time_iso_8601 || u.upload_time).filter(Boolean).sort();
  return {
    ecosystem: 'pypi',
    package: info.name || name,
    version: info.version,
    repo,
    last_release: uploads.length ? uploads[uploads.length - 1].slice(0, 10) : null,
    ...((info.classifiers || []).some((c) => /Development Status :: 7 - Inactive/.test(c)) ? { inactive: true } : {}),
  };
}

async function lookupGithub(ctx, repo) {
  if (!ctx.githubToken) return null;
  const d = await getJson(ctx, `https://api.github.com/repos/${repo}`, { Authorization: `Bearer ${ctx.githubToken}`, 'X-GitHub-Api-Version': '2022-11-28' });
  return d && { full_name: d.full_name, stars: d.stargazers_count, archived: d.archived, pushed_at: d.pushed_at, license: d.license?.spdx_id && d.license.spdx_id !== 'NOASSERTION' ? d.license.spdx_id : null };
}

function cached(key, fn) {
  const hit = pkgCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = fn().catch((e) => { pkgCache.delete(key); throw e; });
  pkgCache.set(key, { at: Date.now(), value });
  if (pkgCache.size > 5000) pkgCache.delete(pkgCache.keys().next().value);
  return value;
}

// Dependency names from a package.json, requirements.txt or pyproject.toml.
export function parseManifest(text) {
  const t = String(text || '');
  try {
    const j = JSON.parse(t);
    if (j && typeof j === 'object') {
      const names = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(j[k] || {}));
      return { ecosystem: 'npm', kind: 'package.json', names: [...new Set(names)] };
    }
  } catch { /* not JSON */ }
  const pep508 = (s) => s.trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/)?.[1];
  if (/^\s*\[(project|tool\.poetry)/m.test(t)) {
    const names = [];
    // dependencies = [ "a>=1", "b[extra]" ]: read quoted strings up to the unquoted ]
    const start = t.search(/^\s*dependencies\s*=\s*\[/m);
    if (start >= 0) {
      let i = t.indexOf('[', start) + 1;
      let quote = null;
      let cur = '';
      for (; i < t.length; i++) {
        const c = t[i];
        if (quote) { if (c === quote) { names.push(pep508(cur)); cur = ''; quote = null; } else cur += c; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === ']') break;
      }
    }
    const poetry = t.match(/^\s*\[tool\.poetry(?:\.group\.[\w-]+)?\.dependencies\]([\s\S]*?)(?=^\s*\[|$(?![\s\S]))/gm) || [];
    for (const block of poetry) for (const m of block.matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/gm)) if (m[1].toLowerCase() !== 'python') names.push(m[1]);
    return { ecosystem: 'pypi', kind: 'pyproject.toml', names: [...new Set(names.filter(Boolean))] };
  }
  const names = t.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter((l) => l && !l.startsWith('-')).map(pep508).filter(Boolean);
  return { ecosystem: 'pypi', kind: 'requirements.txt', names: [...new Set(names)] };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const WORST = { ok: 0, not_in_collection: 0, caution: 1, avoid: 2 };

// One entry → result. Order: explicit repo → (bare name in the collection, when the
// ecosystem is unknown) → registry → collection by the registry's repo → GitHub.
async function checkOne(index, ref, ecosystem, ctx) {
  const raw = String(ref ?? '').trim();
  if (!raw) return { query: ref, status: 'not_in_collection', note: 'empty entry' };
  let eco = ecosystem;
  let name = raw;
  const prefix = raw.match(/^(npm|pypi|pip):(.+)$/i);
  if (prefix) { eco = prefix[1].toLowerCase() === 'npm' ? 'npm' : 'pypi'; name = prefix[2].trim(); }
  if (name.startsWith('@')) eco = 'npm';
  name = name.replace(/^(@?[^@\s=<>~!;\[]+).*$/, '$1'); // drop versions and extras: react@18, requests>=2

  const isRepoRef = !eco && (/github\.com/i.test(name) || /^[\w.-]+\/[\w.-]+$/.test(name));
  if (isRepoRef || !eco) {
    const hit = resolveRepo(index, name);
    if (hit.repo) return fromCollection(index, raw, hit);
    if (isRepoRef) return liveRepoCheck(raw, normaliseRepoRef(name), null, [], { did_you_mean: hit.candidates?.slice(0, 3) || [] }, ctx);
    if (hit.candidates?.length > 1) return { query: raw, status: 'ambiguous', candidates: hit.candidates.slice(0, 5), note: 'Pass ecosystem "npm" or "pypi", or owner/name.' };
  }

  let pkgs;
  try {
    const ecos = eco ? [eco] : ['npm', 'pypi'];
    pkgs = (await Promise.all(ecos.map((e) => cached(`${e}:${name.toLowerCase()}`, () => (e === 'npm' ? lookupNpm : lookupPypi)(ctx, name))))).filter(Boolean);
  } catch (e) {
    return { query: raw, status: 'not_checked', note: `registry lookup failed: ${e.message}` };
  }
  if (!pkgs.length) return { query: raw, status: 'not_in_collection', note: `no ${eco || 'npm or PyPI'} package or repo by this name` };
  // Without an ecosystem, a name on both registries is only safe to pick when
  // exactly one of them points at a repo Astrolab knows.
  const known = pkgs.filter((p) => p.repo && resolveRepo(index, p.repo).repo);
  if (pkgs.length > 1 && known.length !== 1) {
    return {
      query: raw,
      status: 'ambiguous',
      candidates: pkgs.map((p) => `${p.ecosystem}:${p.package}${p.repo ? ` (${p.repo})` : ''}`),
      note: 'This name exists on npm and PyPI. Pass ecosystem, prefix the name (npm:… / pypi:…), or send the manifest.',
    };
  }
  const pkg = known[0] || pkgs[0];
  const registry = { ecosystem: pkg.ecosystem, package: pkg.package, version: pkg.version, repo: pkg.repo, ...(pkg.last_release ? { last_release: pkg.last_release } : {}) };
  const flags = [];
  if (pkg.deprecated) flags.push(['avoid', `deprecated on npm: ${pkg.deprecated}`]);
  if (pkg.inactive) flags.push(['avoid', 'marked "Development Status :: 7 - Inactive" on PyPI']);
  const age = daysSince(pkg.last_release);
  if (age != null && age > STALE_RELEASE_DAYS) flags.push(['caution', `no release for ${age} days`]);
  const others = pkgs.length > 1 ? { also_found_on: pkgs.filter((p) => p !== pkg).map((p) => `${p.ecosystem}:${p.package}${p.repo ? ` (${p.repo})` : ''}`) } : {};

  const inCollection = pkg.repo && resolveRepo(index, pkg.repo).repo;
  if (inCollection) {
    const out = fromCollection(index, raw, { repo: inCollection });
    const status = Object.keys(WORST).find((k) => WORST[k] === Math.max(WORST[out.status], ...flags.map((f) => WORST[f[0]])));
    return { ...out, status, registry, flags: [...flags.map((f) => f[1]), ...out.flags], ...others };
  }

  return liveRepoCheck(raw, pkg.repo, registry, flags, others, ctx, pkg.ecosystem);
}

// A repo Astrolab doesn't curate: registry flags, plus GitHub when a token is set.
async function liveRepoCheck(query, repo, registry, flags, extra, ctx, ecosystem) {
  let github = null;
  if (repo) {
    try { github = await cached(`gh:${repo.toLowerCase()}`, () => lookupGithub(ctx, repo)); } catch { /* optional */ }
  }
  if (github) {
    if (github.archived) flags.push(['avoid', 'repo archived by its owner']);
    const pushed = daysSince(github.pushed_at);
    if (pushed != null && pushed > STALE_PUSH_DAYS) flags.push(['caution', `no push for ${pushed} days`]);
    if (!github.license) flags.push(['caution', 'no license detected']);
  }
  const verdict = flags.some((f) => f[0] === 'avoid') ? 'avoid' : flags.length ? 'caution' : 'not_in_collection';
  const where = [registry && (ecosystem === 'npm' ? 'npm' : 'PyPI'), github && 'GitHub'].filter(Boolean).join(' and ');
  return {
    query,
    status: verdict,
    curated: false,
    full_name: github?.full_name || repo,
    ...(registry ? { registry } : {}),
    ...(github ? { github } : {}),
    flags: flags.map((f) => f[1]),
    note: `Not in the Astrolab collection${where ? `; checked live on ${where}` : '; no live check (set a GitHub token for one)'}${registry && !repo ? ' (no GitHub repo linked)' : ''}.`,
    ...extra,
  };
}

function fromCollection(index, query, hit) {
  const r = hit.repo;
  const risk = assessRisk(r);
  const out = {
    query,
    status: risk.verdict,
    full_name: r.full_name,
    ...(hit.assumed ? { assumed_from_bare_name: true, other_candidates: hit.candidates.slice(1, 4) } : {}),
    lifecycle: r.lifecycle,
    health: r.health,
    bus_factor: r.bus_factor,
    days_since_push: r.days_since_push,
    license: r.license,
    flags: risk.flags,
    notes: risk.notes,
  };
  if (risk.verdict !== 'ok') {
    const { byName } = lookup(index);
    out.healthier_alternatives = r.related
      .map(([n]) => byName.get(n.toLowerCase()))
      .filter((x) => x && assessRisk(x).verdict === 'ok')
      .slice(0, 3)
      .map((x) => x.full_name);
  }
  return out;
}

async function checkDependencies(index, { repos, manifest, ecosystem }, ctx = {}) {
  ctx = { fetch: globalThis.fetch, ...ctx, deadline: Date.now() + DEADLINE_MS };
  if (ecosystem && !['npm', 'pypi'].includes(ecosystem)) throw new Error('ecosystem must be "npm" or "pypi"');
  let entries = [];
  let parsed = null;
  if (manifest != null) {
    if (typeof manifest !== 'string') throw new Error('manifest must be the file contents as a string');
    parsed = parseManifest(manifest);
    entries = parsed.names;
  }
  if (repos != null) {
    if (!Array.isArray(repos)) throw new Error('repos must be an array of strings');
    entries = entries.concat(repos.map((x) => String(x ?? '')));
  }
  if (!entries.length) throw new Error(manifest != null ? 'no dependencies found in manifest' : 'pass repos (an array) or manifest (file contents)');
  const MAX = 100;
  const checked = entries.slice(0, MAX);
  const results = await pool(checked, CONCURRENCY, (ref) => checkOne(index, ref, ecosystem || parsed?.ecosystem, ctx));
  const summary = { ok: 0, caution: 0, avoid: 0, ambiguous: 0, not_in_collection: 0, not_checked: 0 };
  for (const r of results) summary[r.status] = (summary[r.status] || 0) + 1;
  return {
    summary,
    ...(parsed ? { manifest: { kind: parsed.kind, ecosystem: parsed.ecosystem, dependencies: parsed.names.length } } : {}),
    ...(entries.length > MAX ? { truncated: `checked the first ${MAX} of ${entries.length}` } : {}),
    results,
  };
}

// A guide's pick name → the repo it means, preferring repos that guide covers.
function resolvePick(index, row, pick) {
  const { byName, byShort } = lookup(index);
  const exact = byName.get(pick.name.toLowerCase());
  if (exact || pick.name.includes('/')) return exact || null;
  const c = byShort.get(pick.name.toLowerCase()) || [];
  return c.find((x) => x.guides.includes(row.guide)) || (c.length === 1 ? c[0] : null);
}

// Chosen on the dev questions in test/questions.json.
const MIN_COVERAGE = 0.45;
const MIN_RELATIVE = 0.35;

// Term sets per ranking row and guide, plus how rare each term is. Built once per index.
const matcherCache = new WeakMap();
function matcher(index) {
  let m = matcherCache.get(index);
  if (m) return m;
  const { guides } = lookup(index);
  const guideTerms = new Map(index.guides.map((g) => [g.slug, { name: terms(`${g.slug} ${g.title}`), summary: terms(g.summary) }]));
  const none = { name: new Set(), summary: new Set() };
  const rows = index.tasks.map((row) => {
    const g = guideTerms.get(row.guide) || none;
    const detail = terms(`${row.section} ${row.picks.map((p) => `${p.name} ${p.why || ''}`).join(' ')} ${row.note || ''}`);
    // What the recommended repos say about themselves: catches wording the guide doesn't use.
    const repos = row.picks.map((p) => resolvePick(index, row, p)).filter(Boolean);
    const about = terms(repos.map((r) => `${r.description} ${r.topics.join(' ')}`).join(' '));
    return { row, fields: [[terms(row.task), 4], [g.name, 2], [detail, 1], [about, 0.75], [g.summary, 0.5]] };
  });
  const df = new Map();
  for (const { fields } of rows) {
    for (const t of new Set(fields.flatMap(([set]) => [...set]))) df.set(t, (df.get(t) || 0) + 1);
  }
  m = {
    rows,
    guides: [...guides.values()].map((guide) => {
      const g = guideTerms.get(guide.slug);
      const tasks = new Set(rows.filter((r) => r.row.guide === guide.slug).flatMap((r) => [...r.fields[0][0]]));
      return { guide, fields: [[g.name, 4], [g.summary, 1], [tasks, 1]] };
    }),
    idf: (t) => Math.log(1 + rows.length / (1 + (df.get(t) || 0))),
  };
  matcherCache.set(index, m);
  return m;
}

// Agents treat a ranking as the whole field and fill a shortlist with it, even when a
// pick does a different job and they know a better tool.
const SCOPE = 'These rankings only cover repos in Astrolab\'s collection, so standard tools for this job can be missing. Second and third picks often complement the first instead of doing the same job: read each "why", and recommend a pick only if it does this job itself. Fill the remaining places with well-known, maintained projects you know, marked as not scored by Astrolab.';

function findTool(index, { task, limit = 5 }) {
  const q = [...terms(task)];
  if (!q.length) throw new Error('task needs at least one meaningful word');
  const { guides } = lookup(index);
  const m = matcher(index);
  const need = q.reduce((sum, t) => sum + m.idf(t), 0);
  const scoreFields = (fields) => {
    let score = 0;
    let covered = 0;
    for (const t of q) {
      const w = fields.reduce((sum, [set, weight]) => sum + (set.has(t) ? weight : 0), 0);
      if (w) covered += m.idf(t);
      score += w * m.idf(t);
    }
    return { score: (score * covered) / need, coverage: covered / need };
  };
  const scored = m.rows
    .map(({ row, fields }) => ({ row, ...scoreFields(fields) }))
    // Most of what was asked must be about this row. Words no guide knows count
    // against it, so off-topic questions get no picks instead of bad ones.
    .filter((x) => x.coverage >= MIN_COVERAGE)
    .sort((x, y) => y.score - x.score);
  const rows = scored.filter((x) => x.score >= scored[0].score * MIN_RELATIVE).map((x) => x.row);

  const enrich = (row, pick) => {
    const r = resolvePick(index, row, pick);
    const learning = r && assessLearning(guides.get(row.guide), r);
    return r
      ? { ...pick, full_name: r.full_name, stars: r.stars, lifecycle: r.lifecycle, health: r.health, bus_factor: r.bus_factor, risk: (learning || assessRisk(r)).verdict, ...(learning ? { risk_note: learning.note } : {}), url: repoUrl(r) }
      : pick;
  };

  const n = Math.min(Math.max(1, limit | 0), 20);
  const matchingGuides = m.guides
    .map(({ guide, fields }) => ({ guide, ...scoreFields(fields) }))
    .filter((x) => x.coverage >= 0.2)
    .sort((x, y) => y.score - x.score)
    .slice(0, 3)
    .map(({ guide: g }) => ({ slug: g.slug, title: g.title, url: g.url }));

  return {
    task,
    ...(rows.length ? { scope: SCOPE } : {}),
    rankings: rows.slice(0, n).map((row) => ({
      task: row.task,
      guide: row.guide,
      guide_title: guides.get(row.guide)?.title,
      guide_url: guides.get(row.guide)?.url,
      section: row.section,
      picks: row.picks.map((p) => enrich(row, p)),
      ...(row.note ? { note: row.note } : {}),
    })),
    related_guides: matchingGuides,
    ...hintFor(index, rows, matchingGuides),
  };
}

function hintFor(index, rows, matchingGuides) {
  if (!rows.length) {
    // The caller is a language model: it can judge from the titles what word matching missed.
    return {
      hint: 'No ranked task matched these words. If a guide below covers the topic, read it with get_guide (try section "task rankings" or "which one"), or call find_tool again with the usual technical term. Otherwise try search_repos. If nothing fits, Astrolab does not cover this: answer from your own knowledge and say so.',
      all_guides: Object.fromEntries(index.guides.map((g) => [g.slug, g.title])),
    };
  }
  const top = matchingGuides[0];
  if (top && !rows.slice(0, 3).some((r) => r.guide === top.slug)) {
    return { hint: `The closest guide, "${top.slug}", has no ranked row for this. Check it with get_guide before relying on rankings from other guides.` };
  }
  return {};
}

function listGuides(index, { category } = {}) {
  const c = category?.toLowerCase();
  return {
    guides: index.guides
      .filter((g) => !c || String(g.category).toLowerCase().includes(c))
      .map(({ slug, title, category: cat, summary, tool_count, top_tools }) => ({ slug, title, category: cat, summary, tool_count, top_tools })),
  };
}

function splitSections(md) {
  const parts = [];
  let cur = { heading: '(intro)', lines: [] };
  for (const line of md.split('\n')) {
    const h = line.match(/^##\s+(.*)/);
    if (h) { parts.push(cur); cur = { heading: stripMd(h[1]), lines: [line] }; }
    else cur.lines.push(line);
  }
  parts.push(cur);
  return parts.map((p) => ({ heading: p.heading, text: p.lines.join('\n').trim() })).filter((p) => p.text);
}

async function getGuide(index, readGuide, { slug, section }) {
  const g = lookup(index).guides.get(String(slug || '').toLowerCase());
  if (!g) throw new Error(`unknown guide "${slug}". Call list_guides for valid slugs.`);
  const md = await readGuide(g.slug);
  if (md == null) throw new Error(`guide "${g.slug}" is listed but its file is missing`);
  const parts = splitSections(md);
  if (section === 'all') return { text: md };
  if (section == null || section === '') {
    const outline = parts.map((p, i) => `${i}. ${p.heading} (${p.text.length.toLocaleString('en-US')} chars)`).join('\n');
    return {
      text: `# ${g.title}\nSource: ${g.url}\n\n${parts[0]?.text.slice(0, 1500) || ''}\n\n---\nSections (pass section as the number or part of the heading; "all" returns the whole guide, ${md.length.toLocaleString('en-US')} chars):\n${outline}`,
    };
  }
  const want = String(section).toLowerCase();
  const p = /^\d+$/.test(want) ? parts[Number(want)] : parts.find((x) => x.heading.toLowerCase().includes(want));
  if (!p) throw new Error(`no section matching "${section}" in ${g.slug}. Call get_guide without section for the outline.`);
  return { text: `Source: ${g.url}\n\n${p.text}` };
}

// ---- Tool registry (MCP shape) ----------------------------------------------
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: 'find_tool',
    title: 'Find the best tool for a task',
    description:
      'Ranked first/second/third picks for a job (e.g. "extract tables from PDFs", "agent memory", "self-host a vector DB"), taken from the task-ranking tables of hand-curated field guides, with live health and risk for each pick. Use this before recommending a library or tool.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The job to be done, in plain words.' },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      required: ['task'],
    },
    run: (index, _read, args) => findTool(index, args),
  },
  {
    name: 'check_dependencies',
    title: 'Check dependencies for maintenance risk',
    description:
      'Verdict (ok / caution / avoid) for each dependency of a project. Pass manifest (the text of a package.json, requirements.txt or pyproject.toml) or repos (owner/name, GitHub URLs, or package names such as "react-dom", "@vitejs/plugin-react", "pypi:requests"). Package names are resolved to their GitHub repo via npm or PyPI. Repos in the collection get lifecycle, health, last push, license and healthier alternatives; others get registry checks (deprecated, inactive, no release in two years) and are marked not_in_collection. Bus factor 1 is a note, not a verdict.',
    inputSchema: {
      type: 'object',
      properties: {
        manifest: { type: 'string', description: 'Contents of package.json, requirements.txt or pyproject.toml.' },
        repos: { type: 'array', items: { type: 'string' }, maxItems: 100, description: 'e.g. ["react-dom", "qdrant/qdrant", "https://github.com/psf/requests", "pypi:pyyaml"]' },
        ecosystem: { type: 'string', enum: ['npm', 'pypi'], description: 'How to read bare names in repos. Set automatically from a manifest.' },
      },
    },
    run: (index, _read, args, ctx) => checkDependencies(index, args, ctx),
  },
  {
    name: 'get_repo',
    title: 'Get one repo',
    description: 'Full metrics for one repo: stars, lifecycle, health, bus factor, activity, license, risk verdict as a dependency (and as learning material, for courses), the most similar repos (alternatives) and the field guides that cover it.',
    inputSchema: {
      type: 'object',
      properties: { full_name: { type: 'string', description: 'owner/name, a GitHub URL, or a bare repo name' } },
      required: ['full_name'],
    },
    run: (index, _read, args) => getRepo(index, args),
  },
  {
    name: 'search_repos',
    title: 'Search the collection',
    description: 'Keyword search over repo names, topics and descriptions, ranked by relevance with a small boost for stars and health. Optional filters: lifecycle, language, min_health.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        lifecycle: {
          type: 'array',
          items: { type: 'string', enum: ['Hot', 'Rising', 'Classic', 'Mature', 'Declining', 'Abandoned'] },
          description: 'Keep only these lifecycle stages.',
        },
        language: { type: 'string', description: 'Primary language, e.g. Python, TypeScript, Rust.' },
        min_health: { type: 'integer', minimum: 0, maximum: 100 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
      },
      required: ['query'],
    },
    run: (index, _read, args) => searchRepos(index, args),
  },
  {
    name: 'list_guides',
    title: 'List field guides',
    description: 'All field guides (landscape reports) with slug, title, category, summary and top tools. Optional category filter (e.g. "Agents", "AI").',
    inputSchema: { type: 'object', properties: { category: { type: 'string' } } },
    run: (index, _read, args) => listGuides(index, args),
  },
  {
    name: 'get_guide',
    title: 'Read a field guide',
    description:
      'Read a field guide. Without section: intro plus a numbered outline with sizes. With section: that part only (number or part of the heading, e.g. "task rankings", "maintenance"). section "all" returns the whole guide.',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string', description: 'From list_guides, e.g. "rag-tooling".' }, section: { type: 'string' } },
      required: ['slug'],
    },
    run: (index, read, args) => getGuide(index, read, args),
  },
];

for (const t of TOOLS) t.annotations = { title: t.title, ...readOnly };

export function instructionsFor(index) {
  const c = index.counts;
  return `Astrolab: ${c.repos.toLocaleString('en-US')} open-source GitHub repos, starred by one developer and scored for health and lifecycle, with a similarity graph and ${c.guides} field guides (${c.tasks} ranked tasks). Data as of ${String(index.computed_at).slice(0, 10)}.
- Picking a library or tool: find_tool first, then get_guide for the reasoning.
- Adding dependencies: check_dependencies on the list; report "caution"/"avoid" flags to the user.
- Not in the collection means "not scored here", not "bad". The collection is not complete: never fill a shortlist with repos that do a different job. Add well-known, maintained projects you know instead, and say they are not scored here.
Cite the guide_url or repo url you relied on.`;
}
