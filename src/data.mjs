// Where the data comes from.
//
// Default: the live Astrolab site. The index (~2 MB) is cached on disk for
// ASTROLAB_CACHE_HOURS (default 12) and reused when the site can't be reached.
// Guides are fetched on demand and kept in memory.
//
// ASTROLAB_DIR=/path/to/star-astrolab reads a local checkout instead
// (public/data/agent-index.json, public/reports/<slug>.md): offline, and it sees
// unpublished changes.

import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const SITE = (process.env.ASTROLAB_URL || 'https://star-astrolab.vercel.app').replace(/\/+$/, '');
const TTL_MS = (Number(process.env.ASTROLAB_CACHE_HOURS) || 12) * 3600_000;
const CACHE_DIR = process.env.ASTROLAB_CACHE_DIR || join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'astrolab-mcp');
const UA = 'astrolab-mcp (+https://github.com/kaiser-data/astrolab-mcp)';

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

export function createSource({ dir = process.env.ASTROLAB_DIR, log = () => {} } = {}) {
  if (dir) {
    const indexPath = join(dir, 'public/data/agent-index.json');
    if (!existsSync(indexPath)) {
      throw new Error(`${indexPath} not found. Run \`npm run agent-index\` in the star-astrolab checkout.`);
    }
    let index;
    return {
      describe: `local checkout ${dir}`,
      getIndex: async () => (index ??= JSON.parse(await readFile(indexPath, 'utf8'))),
      readGuide: async (slug) => {
        const p = join(dir, 'public/reports', `${slug}.md`);
        return existsSync(p) ? readFile(p, 'utf8') : null;
      },
    };
  }

  const cacheFile = join(CACHE_DIR, 'agent-index.json');
  let index;
  let loading;
  const guides = new Map();

  async function loadIndex() {
    const fresh = await stat(cacheFile).then((s) => Date.now() - s.mtimeMs < TTL_MS, () => false);
    if (fresh) return JSON.parse(await readFile(cacheFile, 'utf8'));
    try {
      const text = await fetchText(`${SITE}/data/agent-index.json`);
      const parsed = JSON.parse(text);
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(cacheFile, text).catch(() => {});
      log(`fetched index from ${SITE} (${parsed.counts?.repos} repos)`);
      return parsed;
    } catch (e) {
      if (existsSync(cacheFile)) {
        log(`could not refresh index (${e.message}); using cached copy`);
        return JSON.parse(await readFile(cacheFile, 'utf8'));
      }
      throw new Error(`could not load the Astrolab index: ${e.message}`);
    }
  }

  return {
    describe: SITE,
    getIndex: async () => {
      if (index) return index;
      loading ??= loadIndex().finally(() => { loading = undefined; });
      return (index = await loading);
    },
    readGuide: async (slug) => {
      if (!guides.has(slug)) {
        guides.set(slug, fetchText(`${SITE}/reports/${encodeURIComponent(slug)}.md`).catch((e) => {
          guides.delete(slug);
          throw e;
        }));
      }
      return guides.get(slug);
    },
  };
}
