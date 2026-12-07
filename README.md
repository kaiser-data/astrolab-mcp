# astrolab-mcp

An MCP server that gives your agent [GitHub Astrolab](https://star-astrolab.vercel.app):
about 3,000 hand-curated open-source repos, each scored for health and lifecycle, plus
37 field guides that rank the best tool for each job.

Your agent can then **pick a library from vetted options** instead of guessing repo
names, and **check a dependency list for maintenance risk** before you add it.

```text
> which library should I use to extract tables from PDFs?

find_tool → 🥇 docling-project/docling   health 97, Mature, ok
            🥈 opendatalab/MinerU        health 80, Mature, ok (bus factor 1)
            source: Document Extraction guide, "Tables & financial documents"
```

## Install

**Hosted (no install).** Use this URL as a remote MCP server:
`https://star-astrolab.vercel.app/api/mcp`

```bash
claude mcp add --transport http astrolab https://star-astrolab.vercel.app/api/mcp
```

In Claude.ai or Claude Desktop: Settings → Connectors → Add custom connector → paste the URL.

**Local (stdio, Node 18.17+).**

```bash
claude mcp add astrolab -- npx -y github:kaiser-data/astrolab-mcp
```

Other clients (Cursor, Windsurf, Claude Desktop config):

```json
{
  "mcpServers": {
    "astrolab": { "command": "npx", "args": ["-y", "github:kaiser-data/astrolab-mcp"] }
  }
}
```

## Tools

All tools are read-only and take no key.

| Tool | What your agent gets |
|---|---|
| `find_tool` | Ranked first, second and third picks for a job, from the guides' ranking tables, with live health and risk for each pick. If nothing matches well, it returns no picks and lists the guides instead |
| `check_dependencies` | Give it a `package.json`, `requirements.txt` or `pyproject.toml` (or a list of package names or repos), and it returns `ok` / `caution` / `avoid` for up to 100 of them. Package names are resolved to their GitHub repo through npm or PyPI. Curated repos get lifecycle, health, last push, license and healthier alternatives. Others get registry checks (deprecated, inactive, no release in two years) and are marked `not_in_collection`. Bus factor 1 is a note, not a verdict |
| `get_repo` | One repo's metrics, risk verdict (for courses also a verdict as learning material), most similar repos and the guides that cover it |
| `search_repos` | Keyword search with lifecycle, language and minimum-health filters |
| `list_guides` | All field guides with category, summary and top tools |
| `get_guide` | A guide's outline first, then one section at a time |

A repo that isn't in Astrolab is reported as `not_in_collection`. That means
nobody vetted it here; it says nothing about its quality.

**What leaves your machine.** `check_dependencies` sends each package *name* to
`registry.npmjs.org` or `pypi.org` to find its repo. Your code and file
contents are never sent anywhere: the manifest is parsed locally (on the hosted
endpoint, on the server). GitHub is only called when you set a token (below).
A bare name like `three` that exists on both npm and PyPI comes back as
`ambiguous`; send the manifest or prefix it (`npm:three`).

## Configuration

| Env var | Default | Effect |
|---|---|---|
| `ASTROLAB_DIR` | unset | Read a local [star-astrolab](https://github.com/kaiser-data/star-astrolab) checkout instead of the site (offline; sees unpublished changes) |
| `ASTROLAB_URL` | `https://star-astrolab.vercel.app` | Site to fetch the data from |
| `ASTROLAB_CACHE_HOURS` | `12` | How long the downloaded index (~2 MB) is reused. If the site is down, the cached copy is used. |
| `ASTROLAB_CACHE_DIR` | `~/.cache/astrolab-mcp` | Where the index is cached |
| `ASTROLAB_GITHUB_TOKEN` or `GITHUB_TOKEN` | unset | Adds a live GitHub check (archived, last push, license) for dependencies Astrolab doesn't curate. Read-only use: a token with no scopes is enough |

## How it works

The data comes from star-astrolab, which refreshes it weekly and publishes
`/data/agent-index.json` and `/reports/<slug>.md`. This server downloads the index
once, caches it, and fetches guides when a tool asks for one. It makes no LLM
calls and sends nothing about your queries anywhere: the only requests are those
two kinds of downloads.

`src/tools.mjs` is the source of truth for the tool logic. star-astrolab vendors
a copy of it for the hosted `/api/mcp` endpoint, so change it here and copy it
over.

## Development

```bash
npm test            # offline, against test/fixture
npm run test:live   # also hits the live site
npm run test:quality   # scores find_tool on 50 questions; add -- --show for the misses
```

`test/questions.json` has a `dev` set to tune on and a `heldout` set that only
measures. Scores on 2026-12-06: 25/25 and 19/25. Trust the second number.

## License

MIT. The data and guides come from [star-astrolab](https://github.com/kaiser-data/star-astrolab) (MIT).
