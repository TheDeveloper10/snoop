import type { EntrypointCandidate, EntrypointKind } from "../../domain/Entrypoint";
import { firstStringLiteral, joinRoutePath } from "../shared/CodeText";
import type { GoFile } from "./GoFile";
import type { GoCallable, GoProject } from "./GoProject";

/** net/http, gorilla/mux, chi, gin, echo and fiber all register routes with calls of this shape. */
const ROUTE_REGISTRATION =
  /\b([A-Za-z_][\w.]*)\.(GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD|Any|Get|Post|Put|Delete|Patch|Options|Head|All|Handle|HandleFunc)\(/g;

const VERBS_WITHOUT_HTTP_METHOD = new Set(["ANY", "ALL", "HANDLE", "HANDLEFUNC"]);

const DATABASE_IMPORTS = [
  "database/sql", "github.com/jmoiron/sqlx", "gorm.io/gorm", "github.com/jackc/pgx", "github.com/lib/pq",
  "go.mongodb.org/mongo-driver", "github.com/uptrace/bun", "entgo.io/ent", "github.com/Masterminds/squirrel",
  "github.com/go-sql-driver/mysql", "github.com/mattn/go-sqlite3", "modernc.org/sqlite",
];

const DATABASE_CALL =
  /\.(Query|QueryRow|QueryContext|QueryRowContext|Queryx|Exec|ExecContext|NamedExec|NamedQuery|Raw|Prepare|PrepareContext|First|Find|Where|Create|Save|Updates?|Delete|InsertOne|InsertMany|FindOne|UpdateOne|UpdateMany|DeleteOne|DeleteMany|Aggregate|SendBatch)\(/;

/** Deterministic rules that find entrypoints in Go code. */
export class GoEntrypointRules {
  constructor(private readonly project: GoProject) {}

  find(file: GoFile): EntrypointCandidate[] {
    return [
      ...this.findHttpRoutes(file),
      ...this.findServeHttpMethods(file),
      ...this.findGrpcMethods(file),
      ...this.findCommands(file),
      ...this.findBackgroundHandlers(file),
      ...this.findMainFunction(file),
      ...this.findDatabaseLayer(file),
    ];
  }

  private findHttpRoutes(file: GoFile): EntrypointCandidate[] {
    const routes: EntrypointCandidate[] = [];
    const groupPrefixes = this.readRouteGroupPrefixes(file);

    for (const match of file.code.matches(ROUTE_REGISTRATION)) {
      const openParenthesis = match.index + match[0].length - 1;
      const callArguments = file.code.callArguments(openParenthesis);
      if (callArguments.length < 2 || !/^["`]/.test(callArguments[0])) continue;

      let path = firstStringLiteral(callArguments[0]) ?? "";
      let verb = match[2].toUpperCase();
      const patternWithMethod = /^([A-Z]+)\s+(\/.*)$/.exec(path); // Go 1.22: mux.HandleFunc("GET /items/{id}", ...)
      if (patternWithMethod) [, verb, path] = patternWithMethod;
      if (path !== "" && !path.startsWith("/")) continue; // http.Post("https://...") is a client call, not a route

      if (VERBS_WITHOUT_HTTP_METHOD.has(verb)) verb = this.readGorillaMethods(file, openParenthesis) ?? "ANY";
      const name = `${verb} ${joinRoutePath(groupPrefixes.get(match[1]) ?? "", path)}`;
      const registrationLine = file.code.lineAt(match.index);
      const handler = this.resolveHandler(file, callArguments[callArguments.length - 1]);
      routes.push(this.handlerEntrypoint("http", name, file, registrationLine, handler));
    }
    return routes;
  }

  /** gin/echo/fiber: `v1 := router.Group("/api/v1")` makes every route on `v1` start with "/api/v1". */
  private readRouteGroupPrefixes(file: GoFile): Map<string, string> {
    const prefixes = new Map<string, string>();
    for (const match of file.code.matches(/(\w+)\s*:?=\s*([\w.]+)\.Group\(\s*"([^"]*)"/g)) {
      prefixes.set(match[1], joinRoutePath(prefixes.get(match[2]) ?? "", match[3]));
    }
    return prefixes;
  }

  /** gorilla/mux: `r.HandleFunc("/x", h).Methods("GET", "POST")`. */
  private readGorillaMethods(file: GoFile, openParenthesis: number): string | null {
    const closeParenthesis = file.code.closingBracket(openParenthesis);
    const methods = /^\s*\.Methods\(([^)]*)\)/.exec(file.code.text.slice(closeParenthesis + 1, closeParenthesis + 120));
    if (!methods) return null;
    const verbs = [...methods[1].matchAll(/"(\w+)"/g)].map((verb) => verb[1]);
    return verbs.length > 0 ? verbs.join("|") : null;
  }

  private findServeHttpMethods(file: GoFile): EntrypointCandidate[] {
    return file.methods
      .filter((method) => method.name === "ServeHTTP")
      .map((method) => {
        const symbol = `${method.receiver}.ServeHTTP`;
        return this.entrypoint("http", symbol, file, method.line, symbol);
      });
  }

  /** A gRPC service is a type that embeds the generated `UnimplementedXxxServer`; its exported methods are the RPCs. */
  private findGrpcMethods(file: GoFile): EntrypointCandidate[] {
    const serviceByType = new Map<string, string>();
    for (const sibling of this.project.packageOf(file)) {
      for (const type of sibling.types) {
        const service = /\bUnimplemented(\w+)Server\b/.exec(type.body);
        if (service) serviceByType.set(type.name, service[1]);
      }
    }

    return file.methods
      .filter((method) => serviceByType.has(method.receiver) && /^[A-Z]/.test(method.name))
      .map((method) => {
        const name = `gRPC ${serviceByType.get(method.receiver)}/${method.name}`;
        return this.entrypoint("grpc", name, file, method.line, `${method.receiver}.${method.name}`);
      });
  }

  /** cobra and urfave/cli commands. */
  private findCommands(file: GoFile): EntrypointCandidate[] {
    const commands: EntrypointCandidate[] = [];
    for (const match of file.code.matches(/\b(cobra|cli)\.Command\s*\{/g)) {
      const open = match.index + match[0].length - 1;
      const close = file.code.closingBracket(open);
      if (close === -1) continue;
      const body = file.code.text.slice(open, close);

      const action = /\b(?:RunE?|Action):\s*([^\n]*)/.exec(body);
      if (!action) continue; // a parent command that only groups sub-commands
      const title = /\b(?:Use|Name):\s*"([^"]+)"/.exec(body)?.[1].split(" ")[0] ?? "(unnamed)";
      const handler = this.resolveHandler(file, action[1].replace(/,\s*$/, ""));
      commands.push(this.handlerEntrypoint("cli", `command ${title}`, file, file.code.lineAt(match.index), handler));
    }
    return commands;
  }

  /** Message subscriptions, cron jobs and AWS Lambda handlers. */
  private findBackgroundHandlers(file: GoFile): EntrypointCandidate[] {
    const rules: Array<{ pattern: RegExp; kind: EntrypointKind; label: string }> = [
      { pattern: /\.(?:Subscribe|QueueSubscribe)\(/g, kind: "message-consumer", label: "subscribe" },
      { pattern: /\.AddFunc\(/g, kind: "scheduled-job", label: "cron" },
      { pattern: /\blambda\.Start\w*\(/g, kind: "serverless", label: "lambda" },
    ];

    const handlers: EntrypointCandidate[] = [];
    for (const { pattern, kind, label } of rules) {
      for (const match of file.code.matches(pattern)) {
        const callArguments = file.code.callArguments(match.index + match[0].length - 1);
        if (callArguments.length === 0) continue;
        const topic = firstStringLiteral(callArguments[0]);
        if (kind !== "serverless" && topic === null) continue;

        const name = topic ? `${label} ${topic}` : `${label} handler`;
        const handler = this.resolveHandler(file, callArguments[callArguments.length - 1]);
        handlers.push(this.handlerEntrypoint(kind, name, file, file.code.lineAt(match.index), handler));
      }
    }
    return handlers;
  }

  private findMainFunction(file: GoFile): EntrypointCandidate[] {
    const line = file.functions.get("main");
    if (file.packageName !== "main" || !line) return [];
    return [this.entrypoint("main", `main (${this.project.importPathOf(file)})`, file, line, "main")];
  }

  private findDatabaseLayer(file: GoFile): EntrypointCandidate[] {
    const usesDatabase = file.imports.some((goImport) =>
      DATABASE_IMPORTS.some((library) => goImport.path.startsWith(library)),
    );
    const firstCall = DATABASE_CALL.exec(file.code.text);
    if (!usesDatabase || !firstCall) return [];

    const firstMethod = file.methods[0];
    const owner = firstMethod?.receiver ?? file.source.path.split("/").pop()!;
    const line = firstMethod?.line ?? file.code.lineAt(firstCall.index);
    return [this.entrypoint("database", `${owner} (database layer)`, file, line, firstMethod?.receiver ?? null)];
  }

  /**
   * Finds the function a handler expression points at. The handler is the last name in the
   * expression that is not itself being called: `auth(h.Create)` and `http.HandlerFunc(h.Create)` -> `h.Create`.
   */
  private resolveHandler(file: GoFile, expression: string): GoCallable | null {
    if (/^func\s*\(/.test(expression)) return null; // written inline at the registration
    const withoutStrings = expression.replace(/"[^"]*"|`[^`]*`/g, '""');
    const references = withoutStrings.match(/[A-Za-z_][\w.]*(?![\w.])(?!\s*\()/g);
    if (!references) return null;

    const segments = references[references.length - 1].split(".");
    const name = segments[segments.length - 1];
    const owner = segments.length > 1 ? segments[segments.length - 2] : null;
    return this.project.findCallable(name, file, owner ? this.guessTypeOf(file, owner) : null);
  }

  /** `userHandler := handlers.NewUserHandler(db)` or `h := &UserHandler{}` -> "UserHandler". */
  private guessTypeOf(file: GoFile, variable: string): string {
    const assignment = new RegExp(`\\b${variable}\\s*:?=\\s*&?(?:\\w+\\.)?(?:New)?([A-Z]\\w*)`).exec(file.code.text);
    return assignment?.[1] ?? variable;
  }

  /** The entrypoint is where the handler code lives; when that is unknown, it is the registration line. */
  private handlerEntrypoint(
    kind: EntrypointKind,
    name: string,
    registeredIn: GoFile,
    registrationLine: number,
    handler: GoCallable | null,
  ): EntrypointCandidate {
    if (!handler) return this.entrypoint(kind, name, registeredIn, registrationLine, null);
    return {
      ...this.entrypoint(kind, name, handler.file, handler.line, handler.symbol),
      registration: { file: registeredIn.source.path, line: registrationLine },
    };
  }

  private entrypoint(kind: EntrypointKind, name: string, file: GoFile, line: number, symbol: string | null): EntrypointCandidate {
    return { kind, name, file: file.source.path, line, symbol, registration: null, details: null, source: "rules" };
  }
}
