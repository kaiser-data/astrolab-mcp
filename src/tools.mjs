// Astrolab agent tools: pure functions over Astrolab's agent-index.json.
// Source of truth for the tool logic. star-astrolab vendors a copy for its hosted
// /api/mcp (scripts/lib/agent-tools.mjs there): change it here, then copy it over.
// No I/O here: callers pass the parsed index and a readGuide(slug) -> markdown|null (or a Promise of it).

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
          const name = stripMd(ticks.length ? ticks[0] : part.split(/[:—(]/)[0]);
          if (!name || name.length > 60 || /^(nothing|none|n\/a)\b/i.test(name)) continue;
          const why = stripMd(ticks.length ? part.replace(`\`${ticks[0]}\``, '') : part.slice(name.length)).replace(/^[\s:—–-]+/, '');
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

// ---- Tools ------------------------------------------------------------------
function searchRepos(index, { query, lifecycle, language, min_health, limit = 10 }) {
  const q = tokens(query);
  if (!q.length) throw new Error('query needs at least one meaningful word');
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
      note: 'Not in the Astrolab collection. That means it was not vetted here, not that it is bad.',
    };
  }
  const r = hit.repo;
  const { byName, guides } = lookup(index);
  const { related, guides: g, community, ...rest } = r;
  return {
    found: true,
    ...(hit.assumed ? { assumed_from_bare_name: true, other_candidates: hit.candidates.slice(1, 4) } : {}),
    ...rest,
    url: repoUrl(r),
    risk: assessRisk(r),
    related: related.map(([name, weight]) => {
      const x = byName.get(name.toLowerCase());
      return { full_name: name, similarity: weight, lifecycle: x?.lifecycle, health: x?.health, stars: x?.stars };
    }),
    guides: g.map((slug) => ({ slug, title: guides.get(slug)?.title, url: guides.get(slug)?.url })),
  };
}

function checkDependencies(index, { repos }) {
  if (!Array.isArray(repos) || !repos.length) throw new Error('repos must be a non-empty array');
  if (repos.length > 100) throw new Error('at most 100 repos per call');
  const results = repos.map((ref) => {
    const hit = resolveRepo(index, ref);
    if (!hit.repo) {
      return hit.candidates?.length > 1
        ? { query: ref, status: 'ambiguous', candidates: hit.candidates.slice(0, 5) }
        : { query: ref, status: 'not_in_collection', did_you_mean: hit.candidates?.slice(0, 3) || [] };
    }
    const r = hit.repo;
    const risk = assessRisk(r);
    const out = {
      query: ref,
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
  });
  const summary = { ok: 0, caution: 0, avoid: 0, ambiguous: 0, not_in_collection: 0 };
  for (const r of results) summary[r.status] += 1;
  return { summary, results };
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
    return r
      ? { ...pick, full_name: r.full_name, stars: r.stars, lifecycle: r.lifecycle, health: r.health, bus_factor: r.bus_factor, risk: assessRisk(r).verdict, url: repoUrl(r) }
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
      hint: 'No ranked task matched these words. If a guide below covers the topic, read it with get_guide (try section "task rankings" or "which one"), or call find_tool again with the usual technical term. Otherwise try search_repos. If nothing fits, Astrolab does not cover this.',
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
    title: 'Check repos for maintenance risk',
    description:
      'Verdict (ok / caution / avoid) for each repo in a list, from lifecycle stage, health score, last push, license and archived status, with healthier alternatives for risky ones. A bus factor of 1 is reported under notes but does not change the verdict. Accepts owner/name, GitHub URLs or bare repo names. Use before adding dependencies.',
    inputSchema: {
      type: 'object',
      properties: {
        repos: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100, description: 'e.g. ["langchain-ai/langgraph", "https://github.com/qdrant/qdrant", "chroma"]' },
      },
      required: ['repos'],
    },
    run: (index, _read, args) => checkDependencies(index, args),
  },
  {
    name: 'get_repo',
    title: 'Get one repo',
    description: 'Full metrics for one repo: stars, lifecycle, health, bus factor, activity, license, risk verdict, the most similar repos (alternatives) and the field guides that cover it.',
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
  return `Astrolab: ${c.repos.toLocaleString('en-US')} hand-curated open-source GitHub repos with health and lifecycle scores, a similarity graph and ${c.guides} field guides (${c.tasks} ranked tasks). Data as of ${String(index.computed_at).slice(0, 10)}.
- Picking a library or tool: find_tool first, then get_guide for the reasoning.
- Adding dependencies: check_dependencies on the list; report "caution"/"avoid" flags to the user.
- Not in the collection means "not vetted here", not "bad".
Cite the guide_url or repo url you relied on.`;
}
