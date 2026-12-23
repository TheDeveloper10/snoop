import { describe, expect, test } from "bun:test";
import { AgentPool } from "../src/pipeline/AgentPool";
import { Phase } from "../src/pipeline/Phase";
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
