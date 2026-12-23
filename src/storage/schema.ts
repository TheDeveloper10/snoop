/**
 * The whole database layout. Everything a run does can be read back from these four tables:
 *
 *   runs        one row per `snoop analyse`
 *   phase_runs  one row per phase of a run, with its full input and output as JSON
 *   llm_calls   one row per request to a model: the query, the raw response, the thinking and the result
 *   run_events  every step in order: phases, progress, agents starting and finishing
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL,            -- running | completed | failed
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  targets_json  TEXT NOT NULL,
  settings_json TEXT NOT NULL,            -- models, efforts and limits used (never the API key)
  error         TEXT
);

CREATE TABLE IF NOT EXISTS phase_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id      TEXT NOT NULL REFERENCES runs(id),
  position    INTEGER NOT NULL,           -- 1-based place of the phase in the pipeline
  name        TEXT NOT NULL,
  status      TEXT NOT NULL,              -- running | completed | failed
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  input_json  TEXT NOT NULL,
  output_json TEXT,
  error       TEXT
);

CREATE TABLE IF NOT EXISTS llm_calls (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id            TEXT NOT NULL REFERENCES runs(id),
  phase_run_id      INTEGER REFERENCES phase_runs(id),
  agent             TEXT NOT NULL,        -- analyzer | critic | verifier | entrypoint-scout | context-scout
  subject           TEXT NOT NULL,        -- what the call was about, e.g. an entrypoint id
  attempt           INTEGER NOT NULL,     -- 1 for the first try, higher for retries
  model             TEXT NOT NULL,
  effort            TEXT NOT NULL,
  request_json      TEXT NOT NULL,        -- system prompt, messages and response schema
  response_json     TEXT,                 -- the raw response body
  reasoning         TEXT,                 -- the model's thinking, when the model returns it
  content           TEXT,                 -- the model's answer
  error             TEXT,
  prompt_tokens     INTEGER,
  completion_tokens INTEGER,
  reasoning_tokens  INTEGER,
  cost_usd          REAL,
  started_at        TEXT NOT NULL,
  duration_ms       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS run_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL REFERENCES runs(id),
  occurred_at  TEXT NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS phase_runs_by_run ON phase_runs(run_id);
CREATE INDEX IF NOT EXISTS llm_calls_by_run  ON llm_calls(run_id);
CREATE INDEX IF NOT EXISTS run_events_by_run ON run_events(run_id);
`;
