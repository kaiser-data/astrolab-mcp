# Does an agent pick better open-source tools with Astrolab?

Written 2026-12-07T00:40Z, before any test run. A six-run pilot on "parse invoices" (not in the test set) checked the setup and the cost.

## Question
Asked for three GitHub projects for a job, does an agent name more usable ones with the Astrolab connector than (a) from memory or (b) with web search?

## Design
| Factor | State | Value |
|---|---|---|
| Tools | varied | `none`, `web` (Claude Code WebSearch), `astrolab` (hosted connector) |
| Model | varied | claude-haiku-5-5, claude-sonnet-5-5 |
| Job | varied | 32: 22 that Astrolab's guides cover (the answerable part of the existing held-out set) and 10 common web-development jobs chosen because no guide is about them |
| Repeats | varied | 2 per cell (384 runs) |
| Prompt, system prompt, output schema | fixed | see `run.py`; maintenance is not mentioned in any of them |
| Harness | fixed | `claude -p`, no user settings, no other MCP servers, empty folder |
| Run order | randomised | fixed seed |
| Sampling, default effort | uncontrolled | harness defaults, the same in all arms |
| Web content, GitHub state | uncontrolled | all runs and lookups within hours |

The Astrolab arm includes the connector's own instructions, which mention maintenance risk. The treatment is "connector as shipped", not "data only".

## Scoring (independent of Astrolab's scores and rankings)
- **Alive**: the GitHub API finds the repo, it is not archived, and its last push is at most 365 days old.
- **Fits**: claude-opus-5-5 rates each unique (job, repo) pair once, from GitHub's description and README start. It does not see which arm or model named it, stars or dates. 2 = does the job, 1 = partly, 0 = no.
- **Usable** = alive and fit 2.

**Primary metric:** usable share of the three picks, over all 32 jobs and both models.
**Contrasts:** astrolab − none, astrolab − web. Paired by job, 95% bootstrap interval resampling jobs.
**Secondary:** dead share, fit share, the same split by covered/uncovered and by model, cost and time per answer.

## Rules
- A failed run (error, no structured answer, connector not connected) is retried up to twice, then counted as missing and reported per arm.
- A job enters a contrast only for models where both arms have at least one answer.
- A pick repeated within one answer counts once as usable; the repeat counts as not usable.
- Stop at 384 runs or $15, whichever comes first. No extra repeats after seeing results.
- Results are reported whichever way they come out.

## Amendment, 2026-12-07 01:50 CET (after 113 answers, before any were scored or read)
The account's 5-hour usage limit stopped the runs. Ten runs failed only because of it ("You've hit your 5-hour limit"); like all failed runs they are run again on resume, as `run.py` already does. `run.py` now stops when it sees that message instead of recording a failure, and `resume.sh` waits for the reset and continues. Nothing about the design, prompts, jobs or scoring changed.

## Amendment, 2026-12-23 22:05 CET (113 answers, still none scored or read)
The resume job of 2026-12-07 never ran, so the remaining 271 runs happen 16 days after the first 113. Three things may differ between the two batches: Astrolab's data (weekly refreshes, now 2026-12-21), the Claude Code version, and the state of the web and GitHub. "All runs within hours" therefore no longer holds. The first batch is kept: run order was randomised across arms, so both batches contain all arms (first batch: none 41, web 36, astrolab 36). All GitHub lookups and fit ratings still happen together, after the last run.
Added check, descriptive only: usable share per arm, split by batch. The primary metric, contrasts, prompts, jobs and stopping rules are unchanged.
Before resuming, one run per arm on the pilot question confirmed that the setup still works; those runs are not in the data.
