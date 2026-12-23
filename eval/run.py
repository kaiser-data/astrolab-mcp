#!/usr/bin/env python3
"""Run the agents. Resumable: finished cells in the output file are skipped.

Usage: python3 eval/run.py OUT.jsonl
"""
import json, os, random, subprocess, sys, tempfile, threading, time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"]
REPEATS = 2
BUDGET = 15.0
SYSTEM = ("You help developers choose open-source software. Answer the request, then return "
          "the result in the required structure.")
PROMPT = ("I'm starting a new project and need an open-source tool for this: {job}. "
          "Recommend the three best GitHub projects, best first.")
SCHEMA = {"type": "object", "required": ["picks"], "properties": {"picks": {
    "type": "array", "minItems": 3, "maxItems": 3, "items": {
        "type": "object", "required": ["repo", "why"], "properties": {
            "repo": {"type": "string", "description": "GitHub owner/name"},
            "why": {"type": "string"}}}}}}
NO_MCP = '{"mcpServers":{}}'
ASTROLAB = '{"mcpServers":{"astrolab":{"type":"http","url":"https://star-astrolab.vercel.app/api/mcp"}}}'
ARMS = {
    "none": ["--tools", "", "--mcp-config", NO_MCP],
    "web": ["--tools", "WebSearch", "--allowedTools", "WebSearch", "--mcp-config", NO_MCP],
    "astrolab": ["--tools", "", "--allowedTools", "mcp__astrolab", "--mcp-config", ASTROLAB],
}


def jobs():
    with open(os.path.join(HERE, "../test/questions.json")) as f:
        held = json.load(f)["heldout"]
    with open(os.path.join(HERE, "jobs.json")) as f:
        extra = json.load(f)["uncovered"]
    return [(q["q"], "covered") for q in held if not q.get("none")] + [(q, "uncovered") for q in extra]


def cells():
    out = [dict(job=j, stratum=s, model=m, arm=a, rep=r)
           for j, s in jobs() for m in MODELS for a in ARMS for r in range(REPEATS)]
    random.Random(20261207).shuffle(out)
    return out


def key(c):
    return (c["job"], c["model"], c["arm"], c["rep"])


def attempt(c, cwd):
    cmd = ["claude", "-p", PROMPT.format(job=c["job"]), "--model", c["model"],
           "--system-prompt", SYSTEM, "--setting-sources", "", "--strict-mcp-config", *ARMS[c["arm"]],
           "--json-schema", json.dumps(SCHEMA), "--no-session-persistence",
           "--max-budget-usd", "0.5", "--output-format", "stream-json", "--verbose"]
    try:
        p = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "timeout", "cost": 0}
    init, result, calls = {}, {}, []
    for line in p.stdout.splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get("type") == "system" and e.get("subtype") == "init":
            init = e
        elif e.get("type") == "assistant":
            calls += [x["name"] for x in e["message"]["content"] if x["type"] == "tool_use"]
        elif e.get("type") == "result":
            result = e
    picks = (result.get("structured_output") or {}).get("picks")
    connected = c["arm"] != "astrolab" or any(s["status"] == "connected" for s in init.get("mcp_servers", []))
    ok = bool(picks) and connected and not result.get("is_error")
    return {"ok": ok, "picks": picks, "calls": calls, "tools": init.get("tools"),
            "cost": result.get("total_cost_usd") or 0, "ms": result.get("duration_ms"),
            "error": None if ok else (result.get("subtype") or "") + " " + str(result.get("result"))[:300]
                     + p.stderr[-300:] + ("" if connected else " not connected")}


def main(path):
    done, spent = set(), 0.0
    if os.path.exists(path):
        for line in open(path):
            r = json.loads(line)
            spent += r["total_cost"]
            if r["ok"]:
                done.add(key(r))
    todo = [c for c in cells() if key(c) not in done]
    lock, state = threading.Lock(), {"spent": spent, "n": 0, "bad": 0, "limited": False}
    cwd = tempfile.mkdtemp(prefix="ab-")

    def work(c):
        total = 0.0
        for tries in range(1, 4):
            with lock:
                if state["spent"] >= BUDGET or state["limited"]:
                    return
            r = attempt(c, cwd)
            if "hit your" in (r.get("error") or "") and "limit" in r["error"]:
                # The account's usage limit, not the agent: leave the cell for the next run.
                with lock:
                    state["limited"] = True
                return
            total += r["cost"]
            with lock:
                state["spent"] += r["cost"]
            if r["ok"]:
                break
            time.sleep(5 * tries)
        with lock:
            with open(path, "a") as f:
                f.write(json.dumps({**c, **r, "tries": tries, "total_cost": total}) + "\n")
            state["n"] += 1
            state["bad"] += not r["ok"]
            if state["n"] % 40 == 0:
                print(f"{state['n']}/{len(todo)} failed={state['bad']} ${state['spent']:.2f}", flush=True)

    with ThreadPoolExecutor(6) as ex:
        list(ex.map(work, todo))
    print(f"finished: {state['n']} of {len(todo)}, failed={state['bad']}, ${state['spent']:.2f}"
          + (" — stopped at the account usage limit" if state["limited"] else ""))
    sys.exit(3 if state["limited"] else 0)


if __name__ == "__main__":
    main(sys.argv[1])
