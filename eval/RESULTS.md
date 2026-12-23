# Results: does an agent pick better open-source tools with Astrolab?

Runs 2026-12-07 and 2026-12-23, scored 2026-12-23. Design and rules: `PROTOCOL.md`.

**No measurable difference on the primary metric.** With Astrolab, 82% of picks were usable, against 80% from memory and 83% with web search available. Astrolab cut dead picks from about 10% to 2%, but its picks fit the job less often, and the two effects cancel out.

## Main table (128 answers per arm, 3 picks each)

| Arm | Usable | Dead | Fits | Cost per answer | Median time |
|---|---|---|---|---|---|
| none (memory) | 80% | 11% | 88% | $0.0032 | 5 s |
| web | 83% | 10% | 91% | $0.0121 | 6 s |
| astrolab | 82% | 2% | 83% | $0.0144 | 8 s |

Dead = not found on GitHub, archived, or no push for more than 365 days. Usable = not dead and rated as doing the job.

| Contrast (32 jobs, paired) | Usable (primary) | Dead | Fits |
|---|---|---|---|
| astrolab − none | +1.8 (−6.2 to +10.2) | −9.1 (−14.8 to −4.4) | −4.9 (−11.5 to +1.3) |
| astrolab − web | −1.0 (−9.4 to +7.3) | −7.8 (−13.3 to −3.1) | −7.8 (−15.4 to −0.5) |

Percentage points with 95% bootstrap intervals. The intervals on the primary metric still allow a gain or a loss of several points. "No difference shown" is not "shown to be equal".

## Secondary splits (exploratory; intervals not corrected for the number of comparisons)

| Group | Usable: none / web / astrolab | astrolab − none | astrolab − web |
|---|---|---|---|
| Jobs the guides cover (22) | 73 / 76 / 77% | +3.8 (−8.0 to +15.5) | +0.4 (−11.0 to +11.7) |
| Jobs they don't (10) | 96 / 98 / 93% | −2.5 (−9.2 to +2.5) | −4.2 (−13.3 to +4.2) |
| Haiku 5.5 | 82 / 84 / 78% | −3.6 (−13.5 to +6.2) | −5.7 (−15.1 to +3.1) |
| Sonnet 5.5 | 78 / 82 / 85% | +7.3 (−0.5 to +15.6) | +3.6 (−4.7 to +13.0) |

- The loss in fit is concentrated in Haiku: −10.4 points against none (−18.8 to −2.6), −14.6 against web (−24.0 to −5.7). For Sonnet it is about zero.
- Astrolab did worst against the other arms on "fake test data for a demo", "find vulnerable dependencies", "background music for a video", "monitoring and alerts for my server", "generate PDFs from HTML" and "make docker images smaller". Typical poor picks: semgrep and syft for vulnerable dependencies, mostlyai and sdv for demo data.
- It did best on "detect hallucinations", "clone a voice", "remove names from text", "transcribe meetings locally" and "read math formulas".
- Astrolab still led to a few dead picks (8 of 384). `tadata-org/fastapi_mcp`, stale by the 365-day rule, was picked in all four "expose a FastAPI service as MCP" answers.

## Checks
- **Completeness:** 384 of 384 cells answered, none missing, no job dropped. Ten earlier failures were the account usage limit and were re-run.
- **Batches (usable, none / web / astrolab):** 7 December 80 / 88 / 82% (41, 36, 36 answers); 23 December 80 / 81 / 82% (87, 92, 92). The batches contain different cells, so this is descriptive only.
- **Judge spot-check:** 20 random ratings read by Claude (not a person) before the tables were opened. One clear disagreement (a face anonymizer rated "partly") and two debatable ones (music generators rated "partly" for "background music for a video").
- **Sensitivity (added after seeing results):** without the music job, usable is +3.0 (−5.1 to +11.0) against none and +0.0 (−8.1 to +8.1) against web. Same conclusion.
- **Cost:** $3.85 for the runs, $1.44 for the judge, at API prices.

## Limitations
- **The web arm often did not search.** In 68 of its 128 answers the model answered without calling WebSearch (53 of 64 for Sonnet). It measures "web search available", not "web search used".
- The runs are 16 days apart; the connector's data was refreshed in between (see the amendment in `PROTOCOL.md`).
- One harness (Claude Code), two models from one family, one judge from the same family, 32 short job descriptions, 2 repeats.
- "Dead" treats finished, stable libraries without a push for a year as unusable.
- On the uncovered jobs, none and web already score 96–98%, so there was almost no room to improve.
- The covered jobs come from the connector's own held-out question set.
