import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentPool } from "../src/pipeline/AgentPool";
import { EarlyStartPhase, Phase, StreamingPhase, type EarlyWork } from "../src/pipeline/Phase";
import { Pipeline } from "../src/pipeline/Pipeline";
import { RunContext } from "../src/pipeline/RunContext";
import type { RunEvent } from "../src/progress/RunEvent";
import { RunEventBus } from "../src/progress/RunEventBus";
import { RunRepository } from "../src/storage/RunRepository";
import { SnoopDatabase } from "../src/storage/SnoopDatabase";

class SplitWords extends Phase<string, string[]> {
  readonly name = "Split";
  async run(sentence: string) {
    return sentence.split(" ");
  }
  summarize(words: string[]) {
    return `${words.length} words`;
  }
}

class CountLetters extends Phase<string[], number> {
  readonly name = "Count";
  async run(words: string[], run: RunContext) {
    run.step(`counting ${words.length} words`);
    return words.join("").length;
  }
  summarize(count: number) {
    return `${count} letters`;
  }
}

/** A phase put between two others must only fit its neighbours' types. */
class DropShortWords extends Phase<string[], string[]> {
  readonly name = "Drop short words";
  async run(words: string[]) {
    return words.filter((word) => word.length > 2);
  }
  summarize(words: string[]) {
    return `${words.length} words left`;
  }
}

class Explode extends Phase<string[], number> {
  readonly name = "Explode";
  async run(): Promise<number> {
    throw new Error("boom");
  }
  summarize() {
    return "";
  }
}

/** Writes down what happens, in order, so tests can see which phase worked when. */
const diary: string[] = [];

/** Hands every word over as soon as it is cut off the sentence. */
class SplitWordByWord extends StreamingPhase<string, string, string[]> {
  readonly name = "Split";
  async runAndHandOver(sentence: string, run: RunContext, handOver: (word: string) => void) {
    const words = sentence.split(" ");
    for (const word of words) {
      if (word === "boom") throw new Error("cannot split boom");
      diary.push(`split off "${word}"`);
      handOver(word);
      await Bun.sleep(1); // gives the next phase time to work on the word
    }
    diary.push("splitting finished");
    return words;
  }
  summarize(words: string[]) {
    return `${words.length} words`;
  }
}

/** Measures each word the moment it arrives. */
class MeasureWords extends EarlyStartPhase<string, string[], number[]> {
  readonly name = "Measure";
  startEarly(run: RunContext): EarlyWork<string, string[], number[]> {
    const lengths = new Map<string, Promise<number>>();
    return {
      accept: (word) => {
        run.step(`measuring ${word}`);
        lengths.set(word, Promise.resolve().then(() => (diary.push(`measured "${word}"`), word.length)));
      },
      finish: (words) => Promise.all(words.map((word) => lengths.get(word)!)),
    };
  }
  protected partsOf(words: string[]) {
    return words;
  }
  summarize(lengths: number[]) {
    return `${lengths.length} lengths`;
  }
}

function newRun() {
  const database = new SnoopDatabase(":memory:");
  const runs = new RunRepository(database);
  const events = new RunEventBus();
  const published: RunEvent[] = [];
  events.subscribe({ handle: (event) => void published.push(event) });
  const run = new RunContext("run-1", events, new AgentPool(1, events));
  runs.startRun(run.runId, ["."], {});
  const phaseRows = () =>
    database.connection.query("SELECT position, name, status, input_json, output_json, error FROM phase_runs ORDER BY position").all() as any[];
  return { run, runs, published, phaseRows };
}

describe("Pipeline", () => {
  test("feeds each phase with the output of the one before and stores every input and output", async () => {
    const { run, runs, published, phaseRows } = newRun();
    const pipeline = Pipeline.startingWith(new SplitWords()).then(new CountLetters());

    expect(await pipeline.execute("to be or not", run, runs)).toBe(9);
    expect(phaseRows()).toEqual([
      { position: 1, name: "Split", status: "completed", input_json: '"to be or not"', output_json: '["to","be","or","not"]', error: null },
      { position: 2, name: "Count", status: "completed", input_json: '["to","be","or","not"]', output_json: "9", error: null },
    ]);
    expect(published.map((event) => event.type)).toEqual([
      "phase-started", "phase-finished", "phase-started", "step", "phase-finished",
    ]);
    expect(published[1]).toMatchObject({ phase: "Split", position: 1, totalPhases: 2, summary: "4 words" });
  });

  test("a new phase can be put between two existing ones", async () => {
    const { run, runs, phaseRows } = newRun();
    const pipeline = Pipeline.startingWith(new SplitWords()).then(new DropShortWords()).then(new CountLetters());

    expect(pipeline.phaseNames).toEqual(["Split", "Drop short words", "Count"]);
    expect(await pipeline.execute("to be or not", run, runs)).toBe(3);
    expect(phaseRows().map((row) => row.name)).toEqual(["Split", "Drop short words", "Count"]);
  });

  test("later phases can read the output of any earlier phase", async () => {
    const { run, runs } = newRun();
    await Pipeline.startingWith(new SplitWords()).then(new CountLetters()).execute("a bc", run, runs);

    expect(run.outputs.of(SplitWords)).toEqual(["a", "bc"]);
    expect(run.outputs.of(CountLetters)).toBe(3);
    expect(() => run.outputs.of(DropShortWords)).toThrow("has not run");
  });

  test("a phase added with thenWithoutWaiting works on every part while the phase before is still running", async () => {
    diary.length = 0;
    const { run, runs, published, phaseRows } = newRun();
    const pipeline = Pipeline.startingWith(new SplitWordByWord()).thenWithoutWaiting(new MeasureWords());

    expect(await pipeline.execute("to be", run, runs)).toEqual([2, 2]);
    expect(diary).toEqual(['split off "to"', 'measured "to"', 'split off "be"', 'measured "be"', "splitting finished"]);

    // Both phases are stored like any other: the second one's input is the first one's whole output.
    expect(phaseRows()).toEqual([
      { position: 1, name: "Split", status: "completed", input_json: '"to be"', output_json: '["to","be"]', error: null },
      { position: 2, name: "Measure", status: "completed", input_json: '["to","be"]', output_json: "[2,2]", error: null },
    ]);
    expect(published.map((event) => `${event.type} ${"phase" in event ? event.phase : ""}`)).toEqual([
      "phase-started Split", "phase-started Measure", "step Measure", "step Measure", "phase-finished Split", "phase-finished Measure",
    ]);
    expect(published[1]).toMatchObject({ alongside: "Split" });
    expect(run.outputs.of(MeasureWords)).toEqual([2, 2]);
  });

  test("a phase that can start early also works after a phase that hands nothing over", async () => {
    const { run, runs } = newRun();
    const pipeline = Pipeline.startingWith(new SplitWords()).then(new MeasureWords());
    expect(await pipeline.execute("not at all", run, runs)).toEqual([3, 2, 3]);

    // @ts-expect-error - SplitWords hands over no parts, so nothing can start early on them.
    Pipeline.startingWith(new SplitWords()).thenWithoutWaiting(new MeasureWords());
  });

  test("when a phase fails, the phase that started early on its parts is stopped too", async () => {
    const { run, runs, phaseRows } = newRun();
    const execution = Pipeline.startingWith(new SplitWordByWord()).thenWithoutWaiting(new MeasureWords()).execute("to boom", run, runs);

    expect(execution).rejects.toThrow("cannot split boom");
    await execution.catch(() => {});
    expect(phaseRows().map((row) => [row.name, row.status, row.error])).toEqual([
      ["Split", "failed", "cannot split boom"],
      ["Measure", "failed", "Stopped because Split failed."],
    ]);
  });

  test("a failing phase stops the run and is recorded as failed", async () => {
    const { run, runs, published, phaseRows } = newRun();
    const pipeline = Pipeline.startingWith(new SplitWords()).then(new Explode()).then(new SplitWords() as never);

    const execution = pipeline.execute("a b", run, runs);
    expect(execution).rejects.toThrow("boom");
    await execution.catch(() => {});
    expect(phaseRows().map((row) => [row.name, row.status, row.error])).toEqual([
      ["Split", "completed", null],
      ["Explode", "failed", "boom"],
    ]);
    expect(published.some((event) => event.type === "phase-failed")).toBe(true);
  });
});

describe("SnoopDatabase", () => {
  test("waits 30 seconds for a busy database file", () => {
    const database = new SnoopDatabase(":memory:");
    expect(database.connection.query("PRAGMA busy_timeout").get()).toEqual({ timeout: 30_000 });
    database.close();
  });

  test("waits from the first statement on, also for a new file that another program holds", () => {
    const path = join(mkdtempSync(join(tmpdir(), "snoop-busy-")), "snoop.sqlite");
    const otherProgram = new Database(path, { create: true });
    otherProgram.exec("CREATE TABLE held (id); BEGIN EXCLUSIVE;");

    // Nothing lets go of the file here, so opening fails. It must fail after the wait, not at once.
    const waitMs = 300;
    const startedAt = performance.now();
    expect(() => new SnoopDatabase(path, waitMs)).toThrow("database is locked");
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(waitMs - 50);

    otherProgram.exec("ROLLBACK;");
    otherProgram.close();
    new SnoopDatabase(path, waitMs).close();
  });
});
