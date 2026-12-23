import type { Codebase } from "../domain/Codebase";
import type { Entrypoint } from "../domain/Entrypoint";
import type { ContextFile, EntrypointContext } from "../domain/EntrypointContext";
import type { SourceFile } from "../domain/SourceFile";
import type { LanguageRegistry } from "../languages/LanguageRegistry";
import { ContextCollector } from "./ContextCollector";
import { EntryFileContextCollector } from "./EntryFileContextCollector";

/** A registration call can span several lines; this many are read at most. */
const MAX_REGISTRATION_LINES = 12;

/**
 * Gathers context with the deterministic language rules: starting at the entrypoint's file,
 * it follows imports and other language relations (same package, interface implementations)
 * breadth-first, so the closest code is collected first.
 */
export class ImportGraphContextCollector extends ContextCollector {
  private readonly entryFileCollector = new EntryFileContextCollector();

  constructor(
    private readonly languages: LanguageRegistry,
    /** How many hops away from the entrypoint file are followed. */
    private readonly maxDepth: number,
    /** Collecting stops when a context is already larger than what can be analyzed. */
    private readonly maxContextTokens: number,
  ) {
    super();
  }

  async collect(entrypoint: Entrypoint, codebase: Codebase): Promise<EntrypointContext> {
    const context = await this.entryFileCollector.collect(entrypoint, codebase);
    const entryFile = context.files.filter((contextFile) => contextFile.depth === 0);

    this.follow(context, [...entryFile, ...this.addRegistrationDependencies(context, codebase)], this.maxDepth, codebase);
    return context;
  }

  /**
   * Files that someone else added bring only their direct dependencies along. Such a file can be
   * a hub (the file that wires the whole application), and following it all the way would
   * pull every handler of the application into the context.
   */
  extend(context: EntrypointContext, addedFiles: ContextFile[], codebase: Codebase): void {
    this.follow(context, addedFiles, 1, codebase);
  }

  /** Adds the dependencies of the start files, their dependencies, and so on, up to `maxHops` away. */
  private follow(context: EntrypointContext, startFiles: ContextFile[], maxHops: number, codebase: Codebase): void {
    const intelligence = this.languages.open(codebase);
    const toVisit = startFiles.map((contextFile) => ({ contextFile, hopsLeft: maxHops }));

    for (let current = toVisit.shift(); current; current = toVisit.shift()) {
      if (current.hopsLeft === 0) continue;
      if (context.estimatedTokens > this.maxContextTokens) return;

      for (const dependency of intelligence.findDependencies(current.contextFile.file)) {
        if (dependency.file.isTest) continue;
        const contextFile: ContextFile = {
          file: dependency.file,
          depth: current.contextFile.depth + 1,
          reason: `${dependency.reason} (needed by ${current.contextFile.file.path})`,
          addedBy: "rules",
        };
        if (context.add(contextFile)) toVisit.push({ contextFile, hopsLeft: current.hopsLeft - 1 });
      }
    }
  }

  /**
   * A routes file registers many handlers. Following all its imports would pull every handler
   * of the application into every context. So only the files named on the registration line
   * itself are added, which is where the middleware of this one route is:
   *
   *   router.post("/users", requireAdmin, userController.create)   ->  the file that declares requireAdmin
   */
  private addRegistrationDependencies(context: EntrypointContext, codebase: Codebase): ContextFile[] {
    const registration = context.entrypoint.registration;
    const registrationFile = registration && codebase.fileAt(registration.file);
    if (!registration || !registrationFile) return [];

    const namesOnRegistration = new Set(this.registrationStatement(registrationFile, registration.line).match(/[A-Za-z_$][\w$]*/g) ?? []);
    const added: ContextFile[] = [];
    for (const dependency of this.languages.open(codebase).findDependencies(registrationFile)) {
      const sharedName = dependency.symbols.find((symbol) => namesOnRegistration.has(symbol));
      if (!sharedName || dependency.file.isTest) continue;
      const contextFile: ContextFile = {
        file: dependency.file,
        depth: 1,
        reason: `declares ${sharedName}, used where the entrypoint is registered`,
        addedBy: "rules",
      };
      if (context.add(contextFile)) added.push(contextFile);
    }
    return added;
  }

  /** The text of the registration call: from its line until its parentheses are closed. */
  private registrationStatement(file: SourceFile, line: number): string {
    const statement: string[] = [];
    let openParentheses = 0;
    for (const text of file.lines.slice(line - 1, line - 1 + MAX_REGISTRATION_LINES)) {
      statement.push(text);
      openParentheses += (text.match(/\(/g)?.length ?? 0) - (text.match(/\)/g)?.length ?? 0);
      if (openParentheses <= 0) break;
    }
    return statement.join("\n");
  }
}
