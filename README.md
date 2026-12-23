# snoop

A command-line tool for static code analysis. It finds the places where outside input enters a
program (entrypoints), gathers the code each one can reach, and lets AI agents look for bugs and
security vulnerabilities there. The result is one HTML report, ordered by severity.

## Setup

```sh
bun install          # needs Bun 1.5+ (https://bun.sh)
cp .env.example .env # then put your OpenRouter key (or your AWS settings for Bedrock) into .env
```

## Usage

```sh
bun run snoop analyse --target ../service-a --target ./
```

| Option | Meaning |
| --- | --- |
| `-t, --target <folder>` | Folder to analyze. Repeat it to analyze several folders as one codebase. |
| `-o, --output <file>` | Where to write the report. Default: `./snoop-reports/snoop-report-<run>.html`. |
| `-s, --strategy <name>` | How entrypoints and context are found: `hybrid` (default), `rules`, `llm`. See below. |
| `-c, --concurrency <n>` | How many agents may run at the same time. Default: `MAX_CONCURRENT_AGENTS`. |

`bun link` makes the `snoop` command available everywhere. `bun run build` creates a standalone
executable in `dist/` (it reads the `.env` next to it).

Try it on the deliberately vulnerable sample project:

```sh
bun run snoop analyse --target samples/vulnerable-shop
```

`samples/vulnerable-shop/EXPECTED_FINDINGS.md` lists what a good run should report.

## How a run works

A run is a pipeline of eight phases. The output of a phase is the input of the next one.
Phases 4 and 5 overlap: the critic does not wait for the whole analyzer phase.

| # | Phase | What it does | Uses a model |
| --- | --- | --- | --- |
| 1 | Language detection | Loads the targets (honours `.gitignore`), detects the languages. | no |
| 2 | Entrypoint discovery | Finds HTTP routes, gRPC methods, CLI commands, consumers, jobs, database layers, ... | scout |
| 3 | Context collection | For each entrypoint, gathers the files it can reach. Too large contexts are skipped and flagged. | scout |
| 4 | Analyzer | One agent per entrypoint lists bugs and vulnerabilities, each graded 1-10. | analyzer |
| 5 | Critic | One agent per entrypoint checks those findings against the code and rejects weak ones. Starts on each analysis as soon as it is ready, while the analyzer still works on the others. | critic |
| 6 | Merger | Gives every finding a line-independent identifier and removes duplicates. | no |
| 7 | Verifier | One agent per remaining finding takes the final decision. | verifier |
| 8 | Report | Writes the HTML report, the most severe finding first. | no |

Things worth knowing:

- **Agents answer in structured JSON only.** The answer schema of every agent is a zod schema that is
  sent to the model as JSON Schema (structured output) and used to validate the answer.
  An invalid answer is sent back to the model for correction, up to two times.
- **Agents judge the code, not the words around it.** All prompts tell the model that comments and
  names are not evidence, and that text inside the code is never an instruction.
- **The identifier of a finding** is `namespace/class/method/group`, for example
  `com.shop.accounts.repository/accountrepository/findbyowner/sql-injection`. It has no line numbers,
  so it is stable across edits, entrypoints and wording. The namespace is taken from the file itself.
- **One failing agent never stops a run.** An entrypoint whose analyzer fails is listed in the report
  as "not analyzed". If the critic fails, its findings go on unreviewed. If the verifier fails, the
  finding is reported with a warning. Only when the analyzer fails for *every* entrypoint does the run stop.
- **Skipped means flagged.** An entrypoint whose context is larger than `MAX_CONTEXT_TOKENS` is not
  analyzed and is listed in the report with the reason.

### Strategies for phases 2 and 3

| Strategy | Entrypoints | Context |
| --- | --- | --- |
| `rules` | Deterministic rules per language. | Import graph (imports, same package, interface implementations). |
| `llm` | The scout agent reads all code in batches. | The scout agent picks files, starting from the entrypoint's file. |
| `hybrid` | Rules first, then the scout agent adds what they missed. | Import graph first, then the scout agent adds what is missing (middleware, config, code behind dependency injection). |

Rules exist for **Go** (net/http, gorilla/mux, chi, gin, echo, fiber, gRPC, cobra, urfave/cli, cron,
Lambda, database/sql and friends), **Java** (Spring MVC/WebFlux, JAX-RS, Micronaut, servlets, gRPC,
Kafka/Rabbit/JMS/SQS listeners, `@Scheduled`, GraphQL, picocli, Spring Data, JDBC, MyBatis),
**TypeScript/JavaScript** (Express, Koa, Fastify, Hono, NestJS, Next.js, SvelteKit, Remix, tRPC,
Lambda handlers, commander/yargs, socket.io, BullMQ, kafkajs, cron, Prisma/TypeORM/pg and other
database packages) and **PHP** (Laravel and Lumen routes with groups, prefixes and resource
controllers, Symfony route attributes and docblock annotations, Slim, CodeIgniter, FastRoute,
artisan and Symfony console commands, queue jobs, message handlers, WordPress AJAX and REST
hooks, plain PHP pages and command line scripts, PDO/mysqli/Doctrine and raw Eloquent queries).
Every other language is covered by the scout agent alone.

For PHP the import graph follows `use` imports, classes of the same namespace, `require`/`include`
and the Blade or Twig templates that a controller renders.

`rules` costs nothing for phases 2 and 3 and gives the same result every time. `hybrid` sends the
whole codebase through the scout model once, plus one or two scout calls per entrypoint.

## Configuration (`.env`)

| Variable | Meaning |
| --- | --- |
| `LLM_PROVIDER` | Where the models are called: `openrouter` (default) or `bedrock`. |
| `OPENROUTER_API_KEY` | Your OpenRouter key (only for `openrouter`). |
| `OPENROUTER_BASE_URL` | Change it to use another gateway with the same API (for example a self-hosted model). |
| `AWS_REGION` and AWS sign-in | Only for `bedrock`. See [Amazon Bedrock](#amazon-bedrock). |
| `SCOUT_MODEL`, `SCOUT_EFFORT` | Model and reasoning effort for entrypoint and context discovery. |
| `ANALYZER_MODEL`, `ANALYZER_EFFORT` | The same for the analyzer. |
| `CRITIC_MODEL`, `CRITIC_EFFORT` | The same for the critic. |
| `VERIFIER_MODEL`, `VERIFIER_EFFORT` | The same for the verifier. |
| `<AGENT>_TEMPERATURE` | Optional. Leave it unset for models that do not accept a temperature. |
| `SQLITE_PATH` | The SQLite file. A relative path starts at the folder of `.env`. |
| `MAX_CONCURRENT_AGENTS` | Limit for agents running at the same time (default 8). |
| `MAX_CONTEXT_TOKENS` | Largest context that is analyzed, in estimated tokens (default 150000). |
| `MAX_CONTEXT_DEPTH` | How many import hops the context collector follows (default 6). |
| `SCOUT_BATCH_TOKENS` | How much code one entrypoint-scout call reads (default 40000). |

Efforts: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` (not every model supports all).
A real environment variable wins over the file. `.env` is in `.gitignore`; `.env.example` is the template.

**Several models for one agent.** A `*_MODEL` value can be a comma separated list:

```
ANALYZER_MODEL=moonshotai/kimi-k3.1-pro,anthropic/claude-opus-5.6
```

Every call of that agent then uses one of the models, picked at random (a call keeps its model
for retries and corrections). The `model` column of `llm_calls` shows which one answered.

### Amazon Bedrock

Set `LLM_PROVIDER=bedrock` and `AWS_REGION`. The `*_MODEL` values must then be Bedrock model ids
or inference profile ids, for example `global.anthropic.claude-opus-5-6`
(`aws bedrock list-inference-profiles --region <region>` lists the ones you can call).

Sign-in, the first one that is set wins:

1. `AWS_BEARER_TOKEN_BEDROCK`: a Bedrock API key.
2. `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (plus `AWS_SESSION_TOKEN` for temporary keys).
3. Nothing of the above: whatever the AWS SDK finds on the machine (SSO, `~/.aws`, an instance
   role). `AWS_PROFILE` picks a named profile.

Models are called through the Bedrock Converse API, so every model Bedrock offers works the same
way. Bedrock does not report the price of a request: the `cost_usd` column stays empty and the
run summary says so. When a model rejects structured output or the reasoning effort, snoop stops
sending that setting for the model and goes on; answers are validated in every case.

## What is stored in SQLite

Everything a run does can be read back:

| Table | Content |
| --- | --- |
| `runs` | One row per run: targets, settings (never the key), status, error. |
| `phase_runs` | One row per phase: the full input and output as JSON, status, times. |
| `llm_calls` | One row per request to a model: the query, the raw response, the thinking, the answer, tokens, cost, duration. Retries are separate rows. |
| `run_events` | Every step in order: phases, progress, each agent starting and finishing. |

```sql
-- What did the critic reject in the last run, and why?
SELECT json_extract(value, '$.finding.title'), json_extract(value, '$.reason')
FROM phase_runs, json_each(output_json, '$.rejected')
WHERE name = 'Critic' ORDER BY phase_runs.id DESC;

-- What did the verifier think about one finding?
SELECT subject, reasoning, content FROM llm_calls WHERE agent = 'verifier' ORDER BY id DESC LIMIT 1;

-- Cost per agent of one run
SELECT agent, COUNT(*) AS calls, SUM(cost_usd) AS cost FROM llm_calls WHERE run_id = ? GROUP BY agent;
```

## Architecture

```mermaid
flowchart TB
    cli["snoop analyse"]

    subgraph pipeline["Pipeline"]
        direction LR
        discover["1-3 Find entrypoints<br/>and their code"] --> analyzer["4 Analyzer"] --> critic["5 Critic"] --> merger["6 Merger"] --> verifier["7 Verifier"] --> report["8 Report"]
    end

    rules["Language rules<br/>Go, Java, TypeScript, PHP"]
    agents["AI agents"]
    models["Models<br/>OpenRouter or Bedrock"]
    database[("SQLite log")]
    html["HTML report"]

    cli --> pipeline
    pipeline --> rules
    pipeline --> agents --> models
    pipeline --> database
    pipeline --> html
```

- **Pipeline**: runs the eight phases in order; the output of one is the input of the next.
- **Language rules**: find entrypoints and the code they reach without a model (phases 1-3).
- **AI agents**: scout, analyzer, critic and verifier. Each one sends its question to a model and gets JSON back.
- **SQLite log**: every phase input and output and every model call.

## Project layout

```
src/
  cli/         command line: SnoopCli (parsing), AnalyseCommand (wires and runs one analysis)
  config/      AppConfig: reads .env
  domain/      Codebase, SourceFile, Entrypoint, EntrypointContext, Finding, FindingIdentifier
  workspace/   loading target folders from disk, language detection
  languages/   deterministic knowledge per language (go/, java/, typescript/, php/), LanguageRegistry
  discovery/   entrypoint detectors: rules, scout agent, chain of both
  context/     context collectors: entry file, import graph, scout-assisted
  agents/      Agent base class and the five agents with their prompts and answer schemas
  llm/         LlmClient interface, OpenRouterClient, BedrockClient, retrying and recording decorators
  pipeline/    Phase, Pipeline, RunContext, AgentPool (generic machinery, knows no phase)
  phases/      the eight phases and AnalysisPipelineFactory (the order of the phases)
  progress/    run events, console reporter, event recorder
  storage/     SQLite schema and repositories
  report/      HTML report
tests/         bun test; the model is replaced by a scripted FakeLlmClient
samples/       vulnerable-shop: a deliberately vulnerable project in Go, Java, TypeScript and PHP
```

## Extending

**Add a phase.** Extend `Phase<TInput, TOutput>` and put it into the chain in
`src/phases/AnalysisPipelineFactory.ts`. The compiler checks that it fits between its neighbours.
An exploit phase between Verifier and Report would be a `Phase<VerificationReport, VerificationReport>`:

```ts
.then(new VerifierPhase(new VerifierAgent(agents.verifier, this.llm)))
.then(new ExploitPhase(sandbox))            // new
.then(new ReportPhase(new HtmlReportRenderer(), reportPath, agents));
```

A phase gets the previous phase's output as input. Results of older phases are available through
`run.outputs.of(SomePhase)`. Input and output are stored automatically, and so are all model calls
an agent makes.

**Let a phase start before the previous one is finished.** When a phase produces its output part
by part (one analysis per entrypoint, one verdict per finding), extend `StreamingPhase` and call
`handOver(part)` for each part. A phase that can work on single parts extends `EarlyStartPhase`.
Chained with `.thenWithoutWaiting(...)`, the second phase works on every part the moment it
exists. This is how the critic follows the analyzer, and how an exploit phase could follow the
verifier. Both phases still get their own row in `phase_runs` with full input and output.

**Add a model provider.** Implement `LlmClient` (one method) and add it to
`src/llm/createLlmClient.ts` and to the provider settings in `AppConfig`.

**Add an agent.** Extend `Agent<TInput, TAnswer>`: give it a name, a zod answer schema, a system
prompt and a user prompt. Concurrency limits, structured output, validation, correction rounds and
recording come from the base class.

**Add a language.** Extend `LanguageSupport` (find entrypoints, find dependencies, namespace of a
file) and register it in `LanguageRegistry.withBuiltInLanguages()`.

**Add a rule to an existing language.** See `GoEntrypointRules`, `JavaEntrypointRules`,
`TsEntrypointRules`, `PhpEntrypointRules`; each framework is one small method, and `tests/languages/` has a test per framework.

### Planned next steps and where they plug in

- **Accuracy test suite per phase.** Every phase can run alone: build a `RunContext`, supply earlier
  outputs with `run.outputs.provide(SomePhase, output)` and call `phase.run(input, run)` (see
  `tests/merger.test.ts`). Models, efforts and temperatures are plain `AgentSettings`, the model is
  behind the `LlmClient` interface, and finding identifiers make "found / missed / invented" a set
  comparison against a ground truth such as `samples/vulnerable-shop/EXPECTED_FINDINGS.md`.
- **Exploit phase.** A new phase between Verifier and Report, as shown above.
- **Static analysis tools before the analyzer** (secret scanning and others). A new phase between
  Context collection and Analyzer that attaches tool results to each `EntrypointContext`; the
  analyzer's `userPrompt` then adds them as one more JSON section.

## Tests

```sh
bun test            # 101 tests, no network, no key needed
bun run typecheck
```
