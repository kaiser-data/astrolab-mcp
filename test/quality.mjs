// Answer quality of find_tool on the real data (live site, or ASTROLAB_DIR).
// Fails when a score drops below its floor. Usage: node test/quality.mjs [--show] [--show-heldout]
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/tools.mjs';
import { createSource } from '../src/data.mjs';

// Measured 2026-12-06: dev 25/25, heldout 19/25 (before the matcher rewrite: 21 and 15).
// Floors sit a little lower because the data changes weekly.
const FLOORS = { dev: 23, heldout: 17 };

const sets = JSON.parse(readFileSync(new URL('./questions.json', import.meta.url), 'utf8'));
const index = await createSource().getIndex();
const find = TOOLS.find((t) => t.name === 'find_tool');
let failed = false;

for (const set of ['dev', 'heldout']) {
  const show = process.argv.includes('--show') && set === 'dev' || process.argv.includes('--show-heldout');
  let first = 0, top3 = 0, good = 0, wrong = 0, answerable = 0;
  for (const c of sets[set]) {
    const r = await find.run(index, null, { task: c.q, limit: 3 });
    const rows = r.rankings.map((x) => `${x.guide}: ${x.task}`);
    let pass;
    if (c.none) pass = rows.length === 0;
    else if (c.guide) pass = r.related_guides.some((g) => g.slug === c.guide);
    else {
      const re = new RegExp(`^(${c.want})`);
      answerable += 1;
      first += re.test(rows[0] || '');
      pass = rows.some((x) => re.test(x));
      top3 += pass;
    }
    good += pass;
    // Picks shown, none of them right: worse than admitting there is no match.
    if (!pass && rows.length) wrong += 1;
    if (show && !(pass && (!c.want || new RegExp(`^(${c.want})`).test(rows[0])))) {
      console.log(`  ${pass ? 'not first' : 'MISS     '} ${c.q} → ${rows.join(' | ') || '(no picks)'} [guides: ${r.related_guides.map((g) => g.slug).join(', ')}]`);
    }
  }
  const n = sets[set].length;
  console.log(`${set}: ${good}/${n} right (ranked tasks: first ${first}/${answerable}, top 3 ${top3}/${answerable}; misleading: ${wrong}); floor ${FLOORS[set]}`);
  if (good < FLOORS[set]) failed = true;
}
if (failed) { console.error('Answer quality dropped below its floor.'); process.exit(1); }
