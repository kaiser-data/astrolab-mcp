// Astrolab agent tools: pure functions over Astrolab's agent-index.json.
// Source of truth for the tool logic. star-astrolab vendors a copy for its hosted
// /api/mcp (scripts/lib/agent-tools.mjs there): change it here, then copy it over.
// No I/O here: callers pass the parsed index and a readGuide(slug) -> markdown|null (or a Promise of it).

const STOP = new Set(
  'a an and are as at be best by can do for from good how i in into is it me my need of on or pick quick should the to tool tools use using want what which with without you your'.split(' '),
);

export function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Crude stemmer for substring matching: "agents"→"agent", "evaluation"/"evaluate"→"evalua".
export const stem = (t) => t.replace(/(ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, '').slice(0, 6);
const GENERIC = new Set(['agent', 'ai', 'llm', 'llms', 'code', 'open', 'source', 'data', 'app', 'local', 'run', 'build', 'model', 'self'].map(stem));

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
  if (r.bus_factor != null && r.bus_factor <= 1) flags.push(['caution', 'bus factor 1 (one maintainer does most of the work)']);
  if (r.days_since_push != null && r.days_since_push > 365) flags.push(['caution', `no push for ${r.days_since_push} days`]);
  if (!r.license) flags.push(['caution', 'no license detected']);
  const verdict = flags.some((f) => f[0] === 'avoid') ? 'avoid' : flags.length ? 'caution' : 'ok';
  return { verdict, flags: flags.map((f) => f[1]) };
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

function findTool(index, { task, limit = 5 }) {
  const q = [...new Set(tokens(task).map(stem))];
  if (!q.length) throw new Error('task needs at least one meaningful word');
  const { guides, byName, byShort } = lookup(index);
  // Per field: which query stems occur in it. Generic words count half, so
  // "agent" alone never carries a match.
  // Long words match by stem prefix ("evaluate" ~ "evaluation"); short ones only as
  // whole words with a plural/verb ending, so "term" never matches "terminal".
  const res = new Map(q.map((s) => [s, new RegExp(s.length >= 6 ? `\\b${esc(s)}` : `\\b${esc(s)}(s|es|ed|ing)?\\b`)]));
  const hits = (text) => {
    const t = String(text || '').toLowerCase();
    return q.filter((s) => res.get(s).test(t));
  };
  const weight = (list) => list.reduce((a, s) => a + (GENERIC.has(s) ? 0.5 : 1), 0);
  const need = weight(q);
  const rows = index.tasks
    .map((row) => {
      const g = guides.get(row.guide);
      const fields = [
        [hits(row.task), 4],
        [hits(row.section), 1],
        [hits(`${g?.title} ${g?.summary}`), 2],
        [hits(row.picks.map((p) => `${p.name} ${p.why || ''}`).join(' ') + ' ' + (row.note || '')), 1],
      ];
      const covered = new Set(fields.flatMap(([h]) => h));
      const coverage = weight([...covered]) / need;
      const score = fields.reduce((a, [h, w]) => a + weight(h) * w, 0) * coverage;
      return [coverage, score, row];
    })
    // Most of the query must be about this row; a lone shared word is noise.
    .filter(([cov, s]) => s > 0 && cov >= (q.length <= 2 ? 0.99 : 0.6))
    .sort((x, y) => y[1] - x[1]);

  const enrich = (row, pick) => {
    let r = byName.get(pick.name.toLowerCase());
    if (!r && !pick.name.includes('/')) {
      const c = byShort.get(pick.name.toLowerCase()) || [];
      r = c.find((x) => x.guides.includes(row.guide)) || (c.length === 1 ? c[0] : null);
    }
    return r
      ? { ...pick, full_name: r.full_name, stars: r.stars, lifecycle: r.lifecycle, health: r.health, risk: assessRisk(r).verdict, url: repoUrl(r) }
      : pick;
  };

  const n = Math.min(Math.max(1, limit | 0), 20);
  const matchingGuides = index.guides
    .map((g) => [weight(hits(g.slug.replace(/-/g, ' '))) * 3 + weight(hits(g.title)) * 2 + weight(hits(`${g.summary} ${g.category}`)), g])
    .filter(([s]) => s >= 1)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 3)
    .map(([, g]) => ({ slug: g.slug, title: g.title, url: g.url }));

  return {
    task,
    rankings: rows.slice(0, n).map(([, , row]) => ({
      task: row.task,
      guide: row.guide,
      guide_title: guides.get(row.guide)?.title,
      guide_url: guides.get(row.guide)?.url,
      section: row.section,
      picks: row.picks.map((p) => enrich(row, p)),
      ...(row.note ? { note: row.note } : {}),
    })),
    related_guides: matchingGuides,
    ...hintFor(rows, matchingGuides),
  };
}

function hintFor(rows, matchingGuides) {
  if (!rows.length) return { hint: 'No ranked task matched. Read a related guide with get_guide, or try search_repos.' };
  const top = matchingGuides[0];
  if (top && !rows.slice(0, 3).some(([, , r]) => r.guide === top.slug)) {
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
      'Verdict (ok / caution / avoid) for each repo in a list, from lifecycle stage, health score, bus factor, last push, license and archived status, with healthier alternatives for risky ones. Accepts owner/name, GitHub URLs or bare repo names. Use before adding dependencies.',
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
