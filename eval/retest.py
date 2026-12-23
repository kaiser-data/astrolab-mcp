#!/usr/bin/env python3
"""Old connector vs new connector on the same data. Design: RETEST.md.

Usage: OLD_DIR=<checkout of the old connector> ASTROLAB_DIR=<star-astrolab checkout> \\
         python3 eval/retest.py dev|fresh OUT_DIR
"""
import json, os, random, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from statistics import mean

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import run, score


def server(path):
    return json.dumps({"mcpServers": {"astrolab": {
        "command": "node", "args": [os.path.join(os.path.abspath(path), "bin/astrolab-mcp.mjs")],
        "env": {"ASTROLAB_DIR": os.environ["ASTROLAB_DIR"]}}}})


def main(which, out):
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(HERE, "retest-jobs.json")) as f:
        jobs = [(j, s) for s, js in json.load(f)[which].items() for j in js]
    base = run.ARMS["astrolab"][:-1]
    run.ARMS.update(old=[*base, server(os.environ["OLD_DIR"])], new=[*base, server(os.path.join(HERE, ".."))])
    arms = ["none", "old", "new"]
    cells = [dict(job=j, stratum=s, model=m, arm=a, rep=r) for j, s in jobs for m in run.MODELS for a in arms for r in range(2)]
    random.Random(20261223).shuffle(cells)
    path = os.path.join(out, "runs.jsonl")
    rows = [json.loads(l) for l in open(path)] if os.path.exists(path) else []
    done = {run.key(r) for r in rows if r["ok"]}
    cwd = tempfile.mkdtemp(prefix="ab-")

    def work(c):
        for _ in range(3):
            # run.attempt checks the connection only for the arm called "astrolab".
            r = run.attempt(c, cwd)
            if r["ok"] and c["arm"] != "none" and not any("astrolab" in t for t in r["tools"] or []):
                r.update(ok=False, error="not connected")
            if r["ok"] or "hit your" in (r["error"] or ""):
                break
        return {**c, **r}

    todo = [c for c in cells if run.key(c) not in done]
    with ThreadPoolExecutor(6) as ex, open(path, "a") as f:
        for r in ex.map(work, todo):
            f.write(json.dumps(r) + "\n")
            f.flush()
            rows.append(r)
    runs = [r for r in rows if r["ok"]]
    print(f"answers {len(runs)} of {len(cells)}, errors {sorted({(r['error'] or '')[:80] for r in rows if not r['ok']})}")

    fp, jp = os.path.join(out, "repos.json"), os.path.join(out, "fit.json")
    facts, fits = score.cached(fp), score.cached(jp)
    need = sorted({score.norm(p["repo"]) for r in runs for p in r["picks"]} - set(facts))
    with ThreadPoolExecutor(6) as ex:
        facts.update(zip(need, ex.map(score.lookup, need)))
    score.save(fp, facts)
    by_job = {}
    for r in runs:
        for p in r["picks"]:
            f = facts[score.norm(p["repo"])]
            if f["exists"]:
                by_job.setdefault(r["job"], {})[f["full_name"].lower()] = f
    todo = [j for j in sorted(by_job) if set(by_job[j]) - set(fits.get(j, {}))]
    with ThreadPoolExecutor(4) as ex:
        for j, (f, _) in zip(todo, ex.map(lambda j: score.judge(j, list(by_job[j]), by_job[j]), todo)):
            fits[j] = f
    score.save(jp, fits)

    for r in runs:
        r["score"] = score.score(r, facts, fits)
    groups = {"all": runs, **{s: [r for r in runs if r["stratum"] == s] for s in dict.fromkeys(s for _, s in jobs)},
              **{m: [r for r in runs if r["model"] == m] for m in run.MODELS}}
    for g, rs in groups.items():
        for a in arms:
            x = [r for r in rs if r["arm"] == a]
            print(f"{g:18} {a:5} n={len(x):3} " + " ".join(f"{m} {100 * mean(r['score'][m] for r in x):5.1f}" for m in ("usable", "dead", "fit"))
                  + f"  ${mean(r['cost'] for r in x):.4f}")
        for b in ("old", "none"):
            print(f"{'':18} new - {b}: " + "; ".join("%s %+.1f (%+.1f to %+.1f)" % (m, *(100 * v for v in score.contrast(rs, "new", b, m)[:3]))
                                                      for m in ("usable", "dead", "fit")))


if __name__ == "__main__":
    main(*sys.argv[1:3])
