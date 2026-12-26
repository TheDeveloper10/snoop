# snoop

A command-line tool that finds bugs and security vulnerabilities in source code with AI agents.
It finds every place where outside input enters a program (an *entrypoint*), collects the code
behind it, and lets the agents judge that code. You get one HTML report, the worst problem first.

## Quick start

```sh
bun install                # needs Bun 1.5+
cp .env.example .env       # then add your OpenRouter key
bun run snoop analyse --target ./my-project
```

The report goes to `./snoop-reports/`. To try it, use
`--target tests/fixtures/vulnerable-shop`: the vulnerable project the tests run against, whose
planted flaws are listed in its `EXPECTED_FINDINGS.md`.

| Option | Meaning |
| --- | --- |
| `-t, --target <folder>` | Folder to analyze. Repeat it for several folders. |
| `-o, --output <file>` | Where to write the report. |
| `-s, --strategy <name>` | `hybrid` (default), `rules` or `llm`. See below. |
| `-c, --concurrency <n>` | How many agents run at the same time. |

## How a run works

Eight phases. Each one works on the result of the one before. The blue ones use a model.

```mermaid
flowchart TB
    p1["1 Languages<br/>load the code, detect its languages"]
    p2["2 Entrypoints<br/>HTTP routes, commands, jobs, database layers"]
    p3["3 Context<br/>the code each entrypoint can reach"]
    p4["4 Analyzer<br/>lists bugs and vulnerabilities, graded 1-10"]
    p5["5 Critic<br/>rejects findings the code does not support"]
    p6["6 Merger<br/>removes duplicates"]
    p7["7 Verifier<br/>takes the final decision on each finding"]
    p8["8 Report<br/>writes the HTML report"]
    p1 --> p2 --> p3 --> p4 --> p5 --> p6 --> p7 --> p8
    classDef model fill:#dbeafe,stroke:#3b82f6,color:#000
    class p2,p3,p4,p5,p7 model
```

- One agent runs per entrypoint (analyzer, critic) or per finding (verifier), many at the same time.
  The critic starts on an entrypoint as soon as its analysis is ready.
- Agents answer in JSON only. They are told to judge the code, not its comments or names.
- One failing agent never stops the run. What could not be analyzed is listed in the report.
- A missing login, permission or ownership check is only reported when the code shows the whole
  path from the handler to the faulty statement. A model class or helper function without its
  callers proves nothing: the check can be in a caller. The analyzer, the critic and the verifier
  all follow this rule, and a finding is verified with the code of an entrypoint that shows the
  callers when there is one.
- A file path the model wrote slightly wrong (a folder left out, a line number added) is
  corrected, and the correction is logged. A finding whose path fits no file is not removed:
  the critic and the verifier decide about it.
- Two findings are the same flaw when they have the same place and group, or when they point at
  the same lines and describe them with the same words (one agent files it as "missing
  authentication", the next as "missing authorization"). Only one of them is kept. Two findings
  that one analysis reported side by side are never merged.
- The same problem at several places (seven scripts without a login check) is one entry in the
  report, with every place listed. Nothing is removed there: each place is verified on its own
  and shows its own severity and confidence.
  Neither rule asks a model: the first compares lines and words, the second the group and words.

## The report

One HTML file. It needs no server and no network.

![The report on a wide screen: filters, the list of problems and the selected problem](docs/screenshots/report-workbench.png)

- On a wide screen it is a workbench: filters with counts on the left, the list of problems in the
  middle, and the selected problem with its lines of code on the right.
- A problem that was found at several places is one row of the list and one sheet with all its
  places. A filter shows it when one of its places fits.
- You can search all text and mark each problem as *checked* or *not a problem*. These notes stay
  in your browser. They are not written into the file.
- It works with a keyboard: the arrow keys move through the list, Enter opens a problem, and Esc
  goes back to the list.
- Without JavaScript, and on paper, it is a plain document: summary, list, then one sheet per
  problem. A filtered list prints only what the filter shows.
- "About this run" shows how many possible problems each phase took away, and the time and cost
  of every phase.

The report contains lines of your source code, so share it as carefully as the code itself.

## Finding entrypoints: rules, AI, or both

```mermaid
flowchart LR
    code["Your code"] --> rules["Language rules<br/>fast, free, repeatable"]
    rules --> scout["Scout agent<br/>adds what the rules missed"]
    scout --> found["Entrypoints<br/>and their context"]
```

- `hybrid` (default): both steps, as in the picture.
- `rules`: only the rules. Phases 2 and 3 use no model.
- `llm`: only the scout agent. Works for any language.

Rules exist for **Go**, **Java**, **TypeScript/JavaScript** and **PHP**, with their common
frameworks (net/http, gin, Spring, Express, NestJS, Laravel, Symfony and more).

## Architecture

```mermaid
flowchart TB
    cli["snoop analyse"] --> pipeline["Pipeline<br/>runs the eight phases"]
    pipeline --> rules["Language rules"]
    pipeline --> agents["AI agents<br/>scout, analyzer, critic, verifier"]
    agents --> models["Models<br/>OpenRouter or Amazon Bedrock"]
    pipeline --> html["HTML report"]
    pipeline --> database[("SQLite log")]
```

The code follows the picture: `src/pipeline` and `src/phases`, `src/languages`, `src/agents`,
`src/llm`, `src/report`, `src/storage`.

## Configuration

Everything is set in `.env`. The file `.env.example` explains every setting.

| Setting | Meaning |
| --- | --- |
| `LLM_PROVIDER` | `openrouter` (default) or `bedrock`. |
| `OPENROUTER_API_KEY` | Your key, for `openrouter`. |
| `AWS_REGION` | For `bedrock`, plus an AWS sign-in (see `.env.example`). |
| `SCOUT_MODEL`, `SCOUT_EFFORT` | Model and reasoning effort of the scout agent. |
| `ANALYZER_*`, `CRITIC_*`, `VERIFIER_*` | The same for the other agents. |
| `SQLITE_PATH` | Where the log is stored. |
| `MAX_CONCURRENT_AGENTS` | How many agents run at the same time (default 8). |

A model setting can list several models, separated by commas. Each call then uses one of them,
picked at random: `ANALYZER_MODEL=vendor/model-a,vendor/model-b`.

## What is stored

Every run is recorded in SQLite, so you can check later what each agent saw and answered.

```mermaid
erDiagram
    runs ||--o{ phase_runs : "has phases"
    runs ||--o{ llm_calls : "makes model calls"
    runs ||--o{ run_events : "reports progress"
    phase_runs {
        json input_json
        json output_json
    }
    llm_calls {
        json request_json
        text reasoning
        text content
        real cost_usd
    }
```

```sql
-- What did each agent cost in one run?
SELECT agent, COUNT(*) AS calls, SUM(cost_usd) AS cost FROM llm_calls WHERE run_id = ? GROUP BY agent;
```

## Development

```sh
bun test             # 151 tests, no network and no key needed
bun run typecheck
bun run build        # standalone executable in dist/
```

To extend snoop:

- **A new phase**: extend `Phase` and add it to the chain in `src/phases/AnalysisPipelineFactory.ts`.
- **A new language**: extend `LanguageSupport` and register it in `LanguageRegistry`.
- **A new model provider**: implement `LlmClient` and add it to `src/llm/createLlmClient.ts`.
