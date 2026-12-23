import { parseArgs } from "node:util";
import { AppConfigLoader, ConfigError } from "../config/AppConfig";
import { STRATEGIES, type Strategy } from "../phases/AnalysisPipelineFactory";
import { TargetNotFoundError } from "../workspace/CodebaseLoader";
import { AnalyseCommand } from "./AnalyseCommand";

const USAGE = `snoop - finds bugs and vulnerabilities in source code with AI agents

Usage:
  snoop analyse --target <folder> [--target <folder> ...] [options]

Options:
  -t, --target <folder>    Folder to analyze. Repeat the option to analyze several folders together.
  -o, --output <file>      Where to write the HTML report (default: ./snoop-reports/snoop-report-<run>.html).
  -s, --strategy <name>    How entrypoints and their context are found:
                             hybrid  language rules first, then an AI agent adds what they missed (default)
                             rules   language rules only (Go, Java, TypeScript/JavaScript, PHP)
                             llm     AI agent only
  -c, --concurrency <n>    How many agents may run at the same time (default: MAX_CONCURRENT_AGENTS in .env).
  -h, --help               Show this text.

Models, efforts, the OpenRouter key and the SQLite path are set in the .env file.
`;

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

class UsageError extends Error {}

/** Reads the command line and runs the matching command. Returns the process exit code. */
export class SnoopCli {
  async run(commandLine: string[]): Promise<number> {
    try {
      return await this.dispatch(commandLine);
    } catch (error) {
      if (error instanceof UsageError) {
        console.error(`${error.message}\n\n${USAGE}`);
        return EXIT_USAGE;
      }
      if (error instanceof ConfigError || error instanceof TargetNotFoundError) {
        console.error(error.message);
        return EXIT_USAGE;
      }
      console.error(error instanceof Error ? error.message : error);
      return EXIT_FAILED;
    }
  }

  private async dispatch(commandLine: string[]): Promise<number> {
    const [command, ...commandArguments] = commandLine;
    if (!command || command === "help" || command === "--help" || command === "-h") {
      console.log(USAGE);
      return EXIT_OK;
    }
    if (command !== "analyse" && command !== "analyze") throw new UsageError(`Unknown command: ${command}`);

    const options = this.parseAnalyseOptions(commandArguments);
    if (options === "help") {
      console.log(USAGE);
      return EXIT_OK;
    }

    const config = new AppConfigLoader().load();
    if (options.concurrency !== null) config.maxConcurrentAgents = options.concurrency;

    const summary = await new AnalyseCommand(config).execute(options);
    console.log(`\nReport: ${summary.reportPath}`);
    return EXIT_OK;
  }

  private parseAnalyseOptions(commandArguments: string[]) {
    let values;
    try {
      ({ values } = parseArgs({
        args: commandArguments,
        options: {
          target: { type: "string", short: "t", multiple: true },
          output: { type: "string", short: "o" },
          strategy: { type: "string", short: "s", default: "hybrid" },
          concurrency: { type: "string", short: "c" },
          help: { type: "boolean", short: "h" },
        },
      }));
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
    if (values.help) return "help" as const;

    const targets = values.target ?? [];
    if (targets.length === 0) throw new UsageError("Give at least one folder with --target.");
    if (!STRATEGIES.includes(values.strategy as Strategy)) {
      throw new UsageError(`--strategy must be one of: ${STRATEGIES.join(", ")}.`);
    }
    const concurrency = values.concurrency === undefined ? null : Number(values.concurrency);
    if (concurrency !== null && (!Number.isInteger(concurrency) || concurrency <= 0)) {
      throw new UsageError("--concurrency must be a whole number above 0.");
    }

    return { targets, strategy: values.strategy as Strategy, reportPath: values.output ?? null, concurrency };
  }
}
