import type { EntrypointCandidate, EntrypointKind } from "../../domain/Entrypoint";
import type { SourceFile } from "../../domain/SourceFile";
import { AnnotationScanner, findAnnotation, type Annotation } from "../shared/AnnotationScanner";
import { firstStringLiteral, joinRoutePath } from "../shared/CodeText";
import type { TsFile } from "./TsFile";
import type { TsProject } from "./TsProject";
import { TsRouteMounts } from "./TsRouteMounts";

const SERVER_FRAMEWORKS = [
  "express", "koa", "@koa/router", "koa-router", "fastify", "hono", "restify", "polka", "elysia", "itty-router", "@hapi/hapi",
];
const HTTP_CLIENT_NAMES = /^(axios|http|https|got|superagent|request|fetch|ky|client|\$http|httpClient|apiClient)$/i;
const ROUTER_LIKE_NAME = /^(app|router|routes?|server|fastify|hono|api|\w*Router|\w*Routes|\w*App)$/;
const ROUTE_CALL = /\b([A-Za-z_$][\w$.]*)\.(get|post|put|delete|patch|options|head|all)\(\s*["'`]/g;
const HTTP_VERB_EXPORT = /\bexport\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;

/** NestJS (and routing-controllers) method decorators -> HTTP method. */
const HTTP_DECORATORS: Record<string, string> = {
  Get: "GET", Post: "POST", Put: "PUT", Delete: "DELETE", Patch: "PATCH", Options: "OPTIONS", Head: "HEAD", All: "ANY",
};

/** NestJS method decorators that make a method an entrypoint of another kind. */
const OTHER_DECORATORS: Record<string, EntrypointKind> = {
  MessagePattern: "message-consumer", EventPattern: "message-consumer", Process: "message-consumer",
  Query: "graphql", Mutation: "graphql", Subscription: "graphql", ResolveField: "graphql",
  SubscribeMessage: "websocket",
  Cron: "scheduled-job", Interval: "scheduled-job", Timeout: "scheduled-job",
  GrpcMethod: "grpc", GrpcStreamMethod: "grpc",
};

const DATABASE_PACKAGES = [
  "@prisma/client", "typeorm", "@nestjs/typeorm", "sequelize", "mongoose", "@nestjs/mongoose", "mongodb", "knex", "pg", "mysql",
  "mysql2", "sqlite3", "better-sqlite3", "bun:sqlite", "drizzle-orm", "kysely", "@mikro-orm/core", "mssql", "oracledb",
];
const DATABASE_CALL =
  /\.(query|execute|raw|\$queryRaw\w*|\$executeRaw\w*|findMany|findFirst|findUnique|findOne|findOneBy|findBy|findAll|findByPk|findById|createQueryBuilder|aggregate|insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|prepare|save|upsert)\s*[(`<]/;

const SOCKET_LIFECYCLE_EVENTS = new Set([
  "connection", "connect", "disconnect", "disconnecting", "error", "close", "open", "listening", "upgrade", "ping", "pong",
]);

/** A handler found in another place than where it is registered. */
interface ResolvedHandler {
  file: SourceFile;
  line: number;
  symbol: string;
}

/** Deterministic rules that find entrypoints in TypeScript and JavaScript code. */
export class TsEntrypointRules {
  private readonly annotationScanner = new AnnotationScanner();
  private readonly routeMounts: TsRouteMounts;

  constructor(private readonly project: TsProject) {
    this.routeMounts = new TsRouteMounts(project);
  }

  find(file: TsFile): EntrypointCandidate[] {
    return [
      ...this.findRouterCalls(file),
      ...this.findRouteObjects(file),
      ...this.findDecoratedHandlers(file),
      ...this.findFileConventionRoutes(file),
      ...this.findRpcProcedures(file),
      ...this.findServerlessHandlers(file),
      ...this.findCommands(file),
      ...this.findBackgroundHandlers(file),
      ...this.findDatabaseLayer(file),
    ];
  }

  /** Express, Koa, Fastify, Hono, ...: `router.get("/users/:id", handler)`. */
  private findRouterCalls(file: TsFile): EntrypointCandidate[] {
    const isServerFile = file.importsFrom(...SERVER_FRAMEWORKS);
    const routes: EntrypointCandidate[] = [];

    for (const match of file.code.matches(ROUTE_CALL)) {
      const receiver = match[1].split(".").pop()!;
      const callArguments = file.code.callArguments(match.index + match[0].lastIndexOf("("));
      if (callArguments.length < 2) continue; // `app.get("setting")` and `map.get("key")` are not routes

      const path = firstStringLiteral(callArguments[0]) ?? "";
      const handlerExpression = callArguments[callArguments.length - 1];
      const looksLikeRoute = path === "" || path === "*" || path.startsWith("/");
      const looksLikeHandler = !/^[{\["'`\d]/.test(handlerExpression); // API clients pass data here, servers pass a function
      const receiverIsRouter = isServerFile ? !HTTP_CLIENT_NAMES.test(receiver) : ROUTER_LIKE_NAME.test(receiver);
      if (!looksLikeRoute || !looksLikeHandler || !receiverIsRouter) continue;

      const verb = match[2] === "all" ? "ANY" : match[2].toUpperCase();
      const mountPrefix = this.routeMounts.prefixOf(file.source);
      const fullPath = path === "*" ? `${mountPrefix}/*` : joinRoutePath(mountPrefix, path);
      const handler = this.resolveHandler(file, handlerExpression);
      routes.push(this.handlerEntrypoint("http", `${verb} ${fullPath}`, file, match.index, handler));
    }
    return routes;
  }

  /** Fastify and hapi: `server.route({ method: "GET", url: "/users", handler })`. */
  private findRouteObjects(file: TsFile): EntrypointCandidate[] {
    const routes: EntrypointCandidate[] = [];
    for (const match of file.code.matches(/\.route\(\s*\{/g)) {
      const open = match.index + match[0].length - 1;
      const close = file.code.closingBracket(open);
      if (close === -1) continue;
      const body = file.code.text.slice(open, close);

      const verbs = /\bmethod:\s*(\[[^\]]*\]|["'`]\w+["'`])/.exec(body)?.[1].match(/\w+/g)?.join("|");
      const path = /\b(?:url|path):\s*(["'`][^"'`]*["'`])/.exec(body)?.[1];
      if (!verbs || !path) continue;

      const handlerName = /\bhandler:\s*([\w$.]+)\s*[,}\n]/.exec(body)?.[1];
      const handler = handlerName ? this.resolveHandler(file, handlerName) : null;
      routes.push(this.handlerEntrypoint("http", `${verbs.toUpperCase()} ${firstStringLiteral(path)}`, file, match.index, handler));
    }
    return routes;
  }

  /** NestJS: `@Controller("users")` classes with `@Get(":id")` methods, resolvers, gateways, cron jobs. */
  private findDecoratedHandlers(file: TsFile): EntrypointCandidate[] {
    if (!file.code.text.includes("@")) return [];
    const decorated = this.annotationScanner.scan(file.code);
    const classes = file.code.matches(/\bclass\s+([A-Za-z_$][\w$]*)/g).map((match) => ({
      name: match[1],
      offset: match.index,
      decorators: decorated.find((candidate) => candidate.offset <= match.index && match.index < candidate.offset + candidate.declaration.length)
        ?.annotations ?? [],
    }));

    const handlers: EntrypointCandidate[] = [];
    for (const { annotations, declaration, offset } of decorated) {
      const method = /^(?:(?:public|private|protected|static|async|override)\s+)*([\w$]+)\s*[(<=]/.exec(declaration);
      const owner = classes.filter((candidate) => candidate.offset < offset).pop();
      if (!method || !owner) continue;

      const entrypoint = this.describeDecoratedMethod(annotations, owner.decorators, `${owner.name}.${method[1]}`);
      if (!entrypoint) continue;
      handlers.push({
        ...entrypoint,
        file: file.source.path,
        line: file.code.lineAt(offset),
        symbol: `${owner.name}.${method[1]}`,
        registration: null,
        details: null,
        source: "rules",
      });
    }
    return handlers;
  }

  private describeDecoratedMethod(
    methodDecorators: Annotation[],
    classDecorators: Annotation[],
    symbol: string,
  ): { kind: EntrypointKind; name: string } | null {
    const controller = findAnnotation(classDecorators, "Controller", "JsonController");
    const route = methodDecorators.find((decorator) => decorator.name in HTTP_DECORATORS);
    if (controller && route) {
      const path = joinRoutePath(firstStringLiteral(controller.arguments) ?? "", firstStringLiteral(route.arguments) ?? "");
      return { kind: "http", name: `${HTTP_DECORATORS[route.name]} ${path}` };
    }

    for (const decorator of methodDecorators) {
      const kind = OTHER_DECORATORS[decorator.name];
      if (!kind) continue;
      if (kind === "graphql" && !findAnnotation(classDecorators, "Resolver")) continue;
      const summary = decorator.arguments.replace(/\s+/g, " ").trim().slice(0, 60);
      return { kind, name: `@${decorator.name}${summary ? `(${summary})` : ""} ${symbol}` };
    }
    return null;
  }

  /** Frameworks where the file's location is the route: Next.js, SvelteKit, Remix. */
  private findFileConventionRoutes(file: TsFile): EntrypointCandidate[] {
    const path = file.source.path;
    const text = file.code.text;
    const routes: EntrypointCandidate[] = [];
    const add = (name: string, offset: number, symbol: string) =>
      routes.push(this.handlerEntrypoint("http", name, file, offset, null, symbol));

    const nextAppRoute = /(?:^|\/)app\/(.*?)\/?route\.[cm]?[jt]sx?$/.exec(path);
    const svelteKitRoute = /(?:^|\/)routes\/(.*?)\/?\+server\.[jt]s$/.exec(path);
    const urlPath = nextAppRoute?.[1] ?? svelteKitRoute?.[1];
    if (urlPath !== undefined) {
      for (const match of file.code.matches(HTTP_VERB_EXPORT)) add(`${match[1]} /${urlPath}`, match.index, match[1]);
    }

    const nextPagesApi = /(?:^|\/)pages\/(api\/.*?)(?:\/index)?\.[cm]?[jt]sx?$/.exec(path);
    const defaultExport = /\bexport\s+default\b/.exec(text);
    if (nextPagesApi && defaultExport) add(`ANY /${nextPagesApi[1]}`, defaultExport.index, "default");

    if (/^\s*["']use server["']/.test(text)) {
      for (const match of file.code.matches(/\bexport\s+async\s+function\s+([\w$]+)/g)) {
        add(`server action ${match[1]}`, match.index, match[1]);
      }
    }

    if (/(?:^|\/)app\/routes\//.test(path)) {
      for (const match of file.code.matches(/\bexport\s+(?:async\s+)?(?:function|const)\s+(loader|action)\b/g)) {
        add(`${match[1]} ${path.split("/").pop()}`, match.index, match[1]);
      }
    }
    return routes;
  }

  /** tRPC: `getUser: publicProcedure.input(...).query(...)`. */
  private findRpcProcedures(file: TsFile): EntrypointCandidate[] {
    const procedures: EntrypointCandidate[] = [];
    for (const match of file.code.matches(/\b([\w$]+)\s*:\s*[\w$.]*[pP]rocedure\b/g)) {
      const chain = file.code.text.slice(match.index, match.index + 800);
      const operation = /\.(query|mutation|subscription)\(/.exec(chain);
      if (!operation) continue;
      procedures.push(this.handlerEntrypoint("http", `tRPC ${operation[1]} ${match[1]}`, file, match.index, null, match[1]));
    }
    return procedures;
  }

  /** AWS Lambda and similar: a function exported under the name "handler". */
  private findServerlessHandlers(file: TsFile): EntrypointCandidate[] {
    const handler = /\bexport\s+(?:const|async\s+function|function)\s+handler\b|\b(?:module\.)?exports\.handler\s*=/.exec(file.code.text);
    return handler ? [this.handlerEntrypoint("serverless", "serverless handler", file, handler.index, null, "handler")] : [];
  }

  /** commander / yargs / cac commands and executable scripts. */
  private findCommands(file: TsFile): EntrypointCandidate[] {
    const commands: EntrypointCandidate[] = [];
    if (file.importsFrom("commander", "yargs", "cac", "sade", "@oclif/core", "clipanion")) {
      for (const match of file.code.matches(/\.command\(\s*(["'`])([^"'`]+)\1/g)) {
        commands.push(this.handlerEntrypoint("cli", `command ${match[2].split(" ")[0]}`, file, match.index, null));
      }
    }
    if (commands.length === 0 && file.source.content.startsWith("#!")) {
      commands.push(this.handlerEntrypoint("main", `script ${file.source.path}`, file, 0, null));
    }
    return commands;
  }

  /** Socket events, queue consumers and cron jobs. */
  private findBackgroundHandlers(file: TsFile): EntrypointCandidate[] {
    const handlers: EntrypointCandidate[] = [];
    const add = (kind: EntrypointKind, name: string, offset: number) =>
      handlers.push(this.handlerEntrypoint(kind, name, file, offset, null));

    if (file.importsFrom("socket.io", "ws", "sockjs", "uWebSockets.js")) {
      for (const match of file.code.matches(/\b[\w$]+\.on\(\s*(["'`])([\w:.-]+)\1/g)) {
        if (!SOCKET_LIFECYCLE_EVENTS.has(match[2])) add("websocket", `socket event ${match[2]}`, match.index);
      }
    }
    if (file.importsFrom("bullmq", "bull")) {
      for (const match of file.code.matches(/\bnew\s+Worker\(\s*(["'`])([^"'`]+)\1/g)) {
        add("message-consumer", `queue worker ${match[2]}`, match.index);
      }
    }
    if (file.importsFrom("kafkajs")) {
      for (const match of file.code.matches(/\beach(Message|Batch)\b/g)) add("message-consumer", "kafka consumer", match.index);
    }
    if (file.importsFrom("amqplib", "amqp-connection-manager")) {
      for (const match of file.code.matches(/\.consume\(/g)) add("message-consumer", "amqp consumer", match.index);
    }
    if (file.importsFrom("node-cron", "node-schedule", "cron")) {
      for (const match of file.code.matches(/\b(?:schedule|scheduleJob|CronJob)\(\s*(["'`])([^"'`]+)\1/g)) {
        add("scheduled-job", `cron ${match[2]}`, match.index);
      }
    }
    return handlers;
  }

  private findDatabaseLayer(file: TsFile): EntrypointCandidate[] {
    const text = file.code.text;
    const usesDatabase = file.importsFrom(...DATABASE_PACKAGES) || /\bprisma\.\w+\.\w+\(|\$queryRaw|\$executeRaw/.test(text);
    const firstCall = DATABASE_CALL.exec(text);
    if (!usesDatabase || !firstCall) return [];

    const owner = /\bclass\s+([A-Za-z_$][\w$]*)/.exec(text);
    const name = owner?.[1] ?? file.source.path.split("/").pop()!;
    const offset = owner?.index ?? firstCall.index;
    return [this.handlerEntrypoint("database", `${name} (database layer)`, file, offset, null, owner?.[1] ?? null)];
  }

  /**
   * Finds where a handler that is passed by name is defined:
   * `router.post("/users", userController.create)` -> the `create` method in user.controller.ts.
   * Returns null when the handler is written inline or cannot be found.
   */
  private resolveHandler(file: TsFile, expression: string): ResolvedHandler | null {
    if (/^(?:async\s+)?(?:function\b|\(|[\w$]+\s*=>)/.test(expression)) return null;

    // The handler is the last name that is not itself being called: `wrap(users.create)` -> `users.create`.
    const withoutBind = expression.replace(/\.bind\([^)]*\)/g, "").replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
    const references = withoutBind.match(/[A-Za-z_$][\w$.]*(?![\w$.])(?!\s*\()/g);
    if (!references) return null;

    const segments = references[references.length - 1].split(".").filter((segment) => segment !== "this");
    if (segments.length === 0) return null;
    const root = segments[0];
    const memberName = segments.length > 1 ? segments[segments.length - 1] : null;

    const origin = file.bindings.get(root) ?? this.bindingOfConstructedClass(file, root);
    if (!origin) {
      const line = this.project.findDefinitionLine(file, memberName ?? root);
      return line ? { file: file.source, line, symbol: segments.join(".") } : null;
    }

    const wantedName = memberName ?? origin.importedName;
    for (const target of this.project.resolveImport(file.source, origin.specifier, memberName ? "*" : [origin.importedName])) {
      const targetFile = this.project.fileOf(target);
      const line = targetFile ? this.project.findDefinitionLine(targetFile, wantedName) : null;
      if (line) return { file: target, line, symbol: memberName ? segments.join(".") : root };
    }
    return null;
  }

  /** `const users = new UserController(db)` -> where UserController is imported from. */
  private bindingOfConstructedClass(file: TsFile, variable: string) {
    const construction = new RegExp(`\\b${variable.replace(/\$/g, "\\$")}\\s*=\\s*new\\s+([\\w$]+)`).exec(file.code.text);
    return construction ? file.bindings.get(construction[1]) : undefined;
  }

  /** The entrypoint is where the handler code lives; when that is unknown, it is the registration line. */
  private handlerEntrypoint(
    kind: EntrypointKind,
    name: string,
    registeredIn: TsFile,
    registrationOffset: number,
    handler: ResolvedHandler | null,
    symbol: string | null = null,
  ): EntrypointCandidate {
    const registrationLine = registeredIn.code.lineAt(registrationOffset);
    const common = { kind, name, details: null, source: "rules" as const };
    if (!handler) return { ...common, file: registeredIn.source.path, line: registrationLine, symbol, registration: null };
    return {
      ...common,
      file: handler.file.path,
      line: handler.line,
      symbol: handler.symbol,
      registration: { file: registeredIn.source.path, line: registrationLine },
    };
  }
}
