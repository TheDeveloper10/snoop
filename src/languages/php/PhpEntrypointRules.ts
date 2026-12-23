import type { EntrypointCandidate, EntrypointKind } from "../../domain/Entrypoint";
import { findAnnotation, type Annotation } from "../shared/AnnotationScanner";
import { firstStringLiteral, joinRoutePath } from "../shared/CodeText";
import type { PhpCallableResolver, PhpHandler } from "./PhpCallableResolver";
import type { PhpFile, PhpFunction, PhpType } from "./PhpFile";
import type { PhpProject } from "./PhpProject";
import type { PhpRouterRules } from "./PhpRouterRules";

/** Attributes that name the HTTP method themselves (spatie/laravel-route-attributes, Spiral). */
const HTTP_ATTRIBUTES: Record<string, string> = {
  Get: "GET", Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE", Options: "OPTIONS", Any: "ANY",
};

/** Attributes that make a class or a method an entrypoint of another kind (Symfony). */
const OTHER_ATTRIBUTES: Record<string, { kind: EntrypointKind; label: string }> = {
  AsMessageHandler: { kind: "message-consumer", label: "message handler" },
  AsCronTask: { kind: "scheduled-job", label: "scheduled task" },
  AsPeriodicTask: { kind: "scheduled-job", label: "scheduled task" },
};

/** Interfaces that make a class an entrypoint: Laravel queue jobs, Symfony Messenger, Ratchet websockets. */
const HANDLER_INTERFACES: Record<string, { kind: EntrypointKind; label: string; method: string }> = {
  ShouldQueue: { kind: "message-consumer", label: "queue job", method: "handle" },
  MessageHandlerInterface: { kind: "message-consumer", label: "message handler", method: "__invoke" },
  MessageComponentInterface: { kind: "websocket", label: "websocket", method: "onMessage" },
};

/** WordPress actions that anyone can call with a request to wp-admin. */
const WORDPRESS_REQUEST_ACTION = /\badd_action\(\s*(["'])(wp_ajax_|admin_post_)(nopriv_)?([\w-]+)\1/g;
const WORDPRESS_REST_METHODS: Record<string, string> = {
  READABLE: "GET", CREATABLE: "POST", EDITABLE: "POST|PUT|PATCH", DELETABLE: "DELETE", ALLMETHODS: "ANY",
};

/** Input that comes straight from the HTTP request. */
const REQUEST_INPUT =
  /\$_(GET|POST|REQUEST|COOKIE|FILES)\b|\$_SERVER\[\s*["'](HTTP_\w+|REQUEST_URI|QUERY_STRING|PATH_INFO|PHP_SELF)["']|php:\/\/input|\bfilter_input\(|\bgetallheaders\(/g;
const COMMAND_LINE_INPUT = /\$argv\b|\$_SERVER\[\s*["']argv["']\s*\]|\bgetopt\(/g;
const STARTS_AN_APPLICATION = /->(run|handle|handleRequest)\(|\bcreateFromGlobals\(|\bRequest::capture\(/;

const REPOSITORY_BASE_TYPE = /(ServiceEntity|Entity|Document)Repository$/;
const DATABASE_API = new RegExp(
  [
    /\b(mysqli_(query|prepare|multi_query|real_query)|mysql_query|pg_(query|query_params|prepare|execute)|sqlsrv_query|oci_parse)\s*\(/,
    /\bDB::(select|insert|update|delete|statement|unprepared|raw|table|connection)\s*\(/,
    /->(whereRaw|selectRaw|orderByRaw|havingRaw|groupByRaw|fromRaw)\s*\(/,
    /->(createQuery|createNativeQuery|createQueryBuilder|executeQuery|executeStatement|fetchAllAssociative|fetchAssociative)\s*\(/,
    /\$wpdb->|->prepare\s*\(/,
    /\$(this->)?(pdo|db|dbh|conn|connection|link|mysqli|database)->(query|exec|execute)\s*\(/,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
);

/** Deterministic rules that find entrypoints in PHP code. */
export class PhpEntrypointRules {
  constructor(
    private readonly project: PhpProject,
    private readonly routerRules: PhpRouterRules,
    private readonly callables: PhpCallableResolver,
  ) {}

  find(file: PhpFile): EntrypointCandidate[] {
    return [
      ...this.routerRules.find(file),
      ...file.types.flatMap((type) => this.findAttributeRoutes(file, type)),
      ...file.types.flatMap((type) => this.findCommand(file, type)),
      ...file.types.flatMap((type) => this.findBackgroundHandlers(file, type)),
      ...this.findGrpcMethods(file),
      ...this.findConsoleRoutes(file),
      ...this.findWordPressHandlers(file),
      ...this.findScript(file),
      ...this.findDatabaseLayer(file),
    ];
  }

  /** Symfony: `#[Route('/orders/{id}', methods: ['GET'])]` on a method, with an optional prefix on the class. */
  private findAttributeRoutes(file: PhpFile, type: PhpType): EntrypointCandidate[] {
    const [classRoute] = this.readRoutes(type.annotations);
    const classPrefix = firstStringLiteral(findAnnotation(type.annotations, "Prefix")?.arguments ?? "") ?? classRoute?.path ?? "";

    // One method can serve several routes; the catalog later lists them as one entrypoint.
    const routes = file.methodsOf(type).flatMap((method) =>
      this.readRoutes(method.annotations).map((route) =>
        this.entrypoint(file, "http", `${route.verbs} ${joinRoutePath(classPrefix, route.path)}`, method.line, type, method),
      ),
    );
    if (routes.length > 0) return routes;

    // A controller with a single action: the route is on the class and the code is in __invoke.
    const invoke = file.method(type, "__invoke");
    if (classRoute && invoke) {
      return [this.entrypoint(file, "http", `${classRoute.verbs} ${joinRoutePath(classRoute.path)}`, invoke.line, type, invoke)];
    }
    if (findAnnotation(type.annotations, "ApiResource")) {
      return [this.entrypoint(file, "http", `API resource ${type.name}`, type.line, type)];
    }
    return [];
  }

  /** The HTTP routes that attributes (or docblock annotations) describe: verbs and path of each. */
  private readRoutes(annotations: Annotation[]): Array<{ verbs: string; path: string }> {
    return annotations.flatMap((annotation) => {
      if (annotation.name === "Route") {
        const path = /\bpath\s*[:=]\s*(["'])(.*?)\1/.exec(annotation.arguments)?.[2] ?? firstStringLiteral(annotation.arguments) ?? "";
        const methods = /\bmethods\s*[:=]\s*(\[[^\]]*\]|\{[^}]*\}|["']\w+["'])/.exec(annotation.arguments)?.[1];
        return [{ verbs: methods?.match(/\w+/g)?.join("|").toUpperCase() ?? "ANY", path }];
      }
      const verb = HTTP_ATTRIBUTES[annotation.name];
      return verb ? [{ verbs: verb, path: firstStringLiteral(annotation.arguments) ?? "" }] : [];
    });
  }

  /** Laravel artisan commands (`$signature = 'orders:prune {--days=}'`) and Symfony console commands (`#[AsCommand('app:prune')]`). */
  private findCommand(file: PhpFile, type: PhpType): EntrypointCandidate[] {
    const attribute = findAnnotation(type.annotations, "AsCommand");
    const extendsCommand = type.superTypes.some((superType) => /Command$/.test(superType)) || this.project.inherits(file, type, "Command");
    if (!attribute && !extendsCommand) return [];

    const body = file.code.text.slice(type.offset, type.end);
    const declaredName =
      firstStringLiteral(attribute?.arguments ?? "") ?? /\$(?:signature|defaultName|name)\s*=\s*(["'])\s*([^\s"']+)/.exec(body)?.[2];
    const run = ["handle", "execute", "__invoke"].map((name) => file.method(type, name)).find(Boolean);
    if (type.isAbstract || (!declaredName && !run)) return [];
    return [this.entrypoint(file, "cli", `command ${declaredName ?? type.name}`, run?.line ?? type.line, type, run)];
  }

  /** Queue jobs, message handlers, scheduled tasks and websocket servers. */
  private findBackgroundHandlers(file: PhpFile, type: PhpType): EntrypointCandidate[] {
    const found: EntrypointCandidate[] = [];
    for (const [interfaceName, handler] of Object.entries(HANDLER_INTERFACES)) {
      const method = file.method(type, handler.method);
      // Also through a base class: `class SendInvoice extends QueuedJob`, `abstract class QueuedJob implements ShouldQueue`.
      const implementsIt = !type.isAbstract && this.project.inherits(file, type, interfaceName);
      if (implementsIt && method) found.push(this.entrypoint(file, handler.kind, `${handler.label} ${type.name}`, method.line, type, method));
    }

    for (const [attributeName, { kind, label }] of Object.entries(OTHER_ATTRIBUTES)) {
      if (findAnnotation(type.annotations, attributeName)) {
        const invoke = file.method(type, "__invoke");
        found.push(this.entrypoint(file, kind, `${label} ${type.name}`, invoke?.line ?? type.line, type, invoke));
      }
      for (const method of file.methodsOf(type)) {
        if (!findAnnotation(method.annotations, attributeName)) continue;
        found.push(this.entrypoint(file, kind, `${label} ${type.name}.${method.name}`, method.line, type, method));
      }
    }
    return found;
  }

  /** gRPC services (RoadRunner, Spiral): every method starts with a `ContextInterface $ctx` parameter. */
  private findGrpcMethods(file: PhpFile): EntrypointCandidate[] {
    return file.functions
      .filter((method) => method.owner?.kind === "class" && /^\s*\\?(?:[\w\\]+\\)?ContextInterface\s+\$/.test(method.parameters))
      .map((method) => this.entrypoint(file, "grpc", `gRPC ${method.owner!.name}/${method.name}`, method.line, method.owner!, method));
  }

  /** Laravel's routes/console.php: `Artisan::command('orders:prune', function () { ... })` and `Schedule::call(...)`. */
  private findConsoleRoutes(file: PhpFile): EntrypointCandidate[] {
    const commands = file.code
      .matches(/\bArtisan::command\(\s*(["'])\s*([^\s"']+)/g)
      .map((match) => this.entrypoint(file, "cli", `command ${match[2]}`, file.code.lineAt(match.index)));
    const tasks = file.code
      .matches(/(?:\bSchedule::|\$schedule->)call\(/g)
      .map((match) => this.entrypoint(file, "scheduled-job", "scheduled task", file.code.lineAt(match.index)));
    return [...commands, ...tasks];
  }

  /** WordPress: AJAX and form actions, and REST routes. */
  private findWordPressHandlers(file: PhpFile): EntrypointCandidate[] {
    const found: EntrypointCandidate[] = [];

    for (const match of file.code.matches(WORDPRESS_REQUEST_ACTION)) {
      const open = match.index + match[0].indexOf("(");
      const page = match[2] === "wp_ajax_" ? "admin-ajax.php" : "admin-post.php";
      const details = match[3] ? "Registered with nopriv: visitors who are not logged in can call it." : null;
      const handler = this.callables.resolve(file, file.code.callArguments(open)[1] ?? "", open);
      found.push(this.registered(file, `ANY /wp-admin/${page}?action=${match[4]}`, open, handler, details));
    }

    for (const match of file.code.matches(/\bregister_rest_route\(/g)) {
      const open = match.index + match[0].length - 1;
      const [namespace = "", route = "", options = ""] = file.code.callArguments(open);
      const constant = /WP_REST_Server::(\w+)/.exec(options)?.[1] ?? "";
      const methods = WORDPRESS_REST_METHODS[constant] ?? /["']methods["']\s*=>\s*(["'])([\w,\s|]+)\1/.exec(options)?.[2].match(/\w+/g)?.join("|") ?? "GET";
      const callback = /["']callback["']\s*=>\s*((?:\[|array\s*\()[^\])]*[\])]|[^,\])]+)/.exec(options)?.[1] ?? "";
      const path = joinRoutePath("wp-json", firstStringLiteral(namespace) ?? "", firstStringLiteral(route) ?? "");
      found.push(this.registered(file, `${methods.toUpperCase()} ${path}`, open, this.callables.resolve(file, callback, open), null));
    }
    return found;
  }

  /**
   * Plain PHP without a framework: a file that is requested directly and reads the request itself,
   * a command line script, or the front controller that starts the application.
   */
  private findScript(file: PhpFile): EntrypointCandidate[] {
    if (file.types.length > 0) return [];
    const path = file.source.path;
    const firstTopLevel = (pattern: RegExp) => file.code.matches(pattern).find((match) => file.isTopLevel(match.index));

    const requestInput = firstTopLevel(REQUEST_INPUT);
    if (requestInput) return [this.entrypoint(file, "http", `page ${path}`, file.code.lineAt(requestInput.index))];

    const commandLineInput = firstTopLevel(COMMAND_LINE_INPUT);
    if (commandLineInput) return [this.entrypoint(file, "cli", `script ${path}`, file.code.lineAt(commandLineInput.index))];
    if (/^#!.*\bphp\b/.test(file.source.content)) return [this.entrypoint(file, "cli", `script ${path}`, 1)];

    const start = /(^|\/)index\.php$/.test(path) ? STARTS_AN_APPLICATION.exec(file.code.text) : null;
    return start ? [this.entrypoint(file, "main", `front controller ${path}`, file.code.lineAt(start.index))] : [];
  }

  private findDatabaseLayer(file: PhpFile): EntrypointCandidate[] {
    const type = file.primaryType;
    const firstCall = DATABASE_API.exec(file.code.text);
    const isRepository = type?.superTypes.some((superType) => REPOSITORY_BASE_TYPE.test(superType)) ?? false;
    if (!firstCall && !isRepository) return [];

    const name = type?.name ?? file.source.path.split("/").pop()!;
    const line = type?.line ?? file.code.lineAt(firstCall!.index);
    return [this.entrypoint(file, "database", `${name} (database layer)`, line, type)];
  }

  /** An entrypoint whose code is in this file. */
  private entrypoint(
    file: PhpFile,
    kind: EntrypointKind,
    name: string,
    line: number,
    type: PhpType | null = null,
    method: PhpFunction | null = null,
  ): EntrypointCandidate {
    const symbol = type && method ? `${type.name}.${method.name}` : (type?.name ?? null);
    return { kind, name, file: file.source.path, line, symbol, registration: null, details: null, source: "rules" };
  }

  /** An HTTP entrypoint that is registered with a call; its code may be in another place. */
  private registered(file: PhpFile, name: string, callOffset: number, handler: PhpHandler | null, details: string | null): EntrypointCandidate {
    const registrationLine = file.code.lineAt(callOffset);
    const common = { kind: "http" as const, name, details, source: "rules" as const };
    if (!handler) return { ...common, file: file.source.path, line: registrationLine, symbol: null, registration: null };
    return {
      ...common,
      file: handler.file.path,
      line: handler.line,
      symbol: handler.symbol,
      registration: { file: file.source.path, line: registrationLine },
    };
  }
}
