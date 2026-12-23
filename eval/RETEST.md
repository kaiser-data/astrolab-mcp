# Retest: does telling agents the list is incomplete raise fit?

Written 2026-12-23, before any run on the fresh jobs.

**Why.** In `RESULTS.md`, Astrolab's picks fit the job less often. The cause: agents took the ranked picks for the whole field and filled three places with collection repos that do another job (semgrep for vulnerable dependencies), although they name better tools from memory.

**Change under test.** `find_tool` results carry a `scope` text and the server instructions say the collection is incomplete: recommend a pick only if it does the job itself, otherwise add known, maintained projects marked as not vetted. The text was tuned on nine weak jobs from the first eval (`dev` in `retest-jobs.json`) and then frozen. Those jobs are no longer a fair test.

**Design.** Arms `none`, `old` (main before the change), `new`. 24 fresh jobs: 12 reworded from guide tasks (seeded random order; tasks used in earlier questions and labels that make no sense on their own were skipped), 12 general ones written without checking the collection. Haiku 5.5 and Sonnet 5.5, 2 repeats, 288 runs. Both connectors run locally over stdio on the same data snapshot (2026-12-21). Prompts, judge and scoring as in `PROTOCOL.md`.

**Primary:** usable share, new − old, paired by job, 95% bootstrap interval.
**Guard:** dead share, new − old. Opening the list could bring dead repos back; a clear rise is a reason not to ship.
**Secondary:** fit; new − none; splits by stratum and model.

No extra repeats and no change to the text after seeing the fresh results.

# Results (2026-12-23, 288 of 288 answers)

**The change helped.** On the fresh jobs, usable picks rose by 5.2 points against the old connector (95% interval +0.7 to +10.4).

| Arm | Usable | Dead | Fits | Cost per answer |
|---|---|---|---|---|
| none (memory) | 78.5% | 9.0% | 86.8% | $0.0031 |
| old connector | 78.8% | 3.5% | 82.3% | $0.0132 |
| new connector | 84.0% | 5.9% | 88.5% | $0.0106 |

| Contrast (24 jobs, paired) | Usable | Dead | Fits |
|---|---|---|---|
| new − old (primary) | +5.2 (+0.7 to +10.4) | +2.4 (−0.7 to +5.9) | +6.2 (+0.3 to +13.2) |
| new − none | +5.6 (+1.4 to +10.4) | −3.1 (−7.3 to +0.3) | +1.7 (−1.7 to +5.9) |

- **The guard held, but not for free.** Dead picks went from 3.5% to 5.9%. The interval includes zero, so this is not a clear rise, but a rise of a few points is possible. Four of the 17 dead picks are misremembered or malformed repo names.
- **The gain is on jobs the guides cover:** +11.1 (+3.5 to +19.4) there, −0.7 (−4.2 to +2.1) on the general jobs.
- **By model:** Sonnet 5.5 +8.3 (+0.7 to +16.7), Haiku 5.5 +2.1 (−2.1 to +6.9).
- **On the nine tuning jobs** usable went from 44% to 57%, still below memory alone (67%). Those numbers are optimistic, because the text was tuned on them.

**Limits.** 24 jobs, and the primary interval only just excludes zero. The 12 covered jobs are reworded from Astrolab's own guide tasks, so new − none favours Astrolab there. No web arm. Same harness, model family and judge family as before; splits are not corrected for multiple comparisons. `old` is commit `1d5ff6c`. The guide-row fixes in star-astrolab are not part of this test.
