import type { EntrypointCandidate } from "../../domain/Entrypoint";
import { firstStringLiteral, joinRoutePath } from "../shared/CodeText";
import { findCall, readCallChains, type CallChain, type ChainCall } from "./PhpCallChain";
import type { PhpCallableResolver, PhpHandler } from "./PhpCallableResolver";
import type { PhpFile } from "./PhpFile";
import type { PhpProject } from "./PhpProject";

/** Variables that hold a router: `$app` (Slim), `$router` (Lumen), `$routes` (CodeIgniter), `$group`, `$r` (FastRoute). */
const ROUTER_VARIABLE = /^(app|router|routes?|group|r|api|collector|\w*[Rr]outer|\w*[Rr]outes|\w*[Cc]ollector)$/;
const VERB_CALLS = ["get", "post", "put", "patch", "delete", "options", "head", "any"];
/** `match(['GET', 'POST'], '/path', handler)` and friends: the verbs are the first argument. */
const VERBS_FIRST_CALLS = ["match", "map", "addRoute"];
const RESOURCE_CALLS = ["resource", "apiResource"];

/** The routes that Laravel's `Route::resource('photos', PhotoController::class)` creates. */
const RESOURCE_ROUTES = [
  { method: "index", verb: "GET", path: "" },
  { method: "create", verb: "GET", path: "/create" },
  { method: "store", verb: "POST", path: "" },
  { method: "show", verb: "GET", path: "/{id}" },
  { method: "edit", verb: "GET", path: "/{id}/edit" },
  { method: "update", verb: "PUT", path: "/{id}" },
  { method: "destroy", verb: "DELETE", path: "/{id}" },
];
const PAGES_OF_FORMS = ["create", "edit"]; // an API resource has no pages with forms

/** What routes share: `Route::prefix('admin')->controller(UserController::class)->...` */
interface RouteSettings {
  prefix: string;
  /** The class a bare method name ('show') belongs to. */
  controller: string | null;
}

/** A `group(...)` call: the routes written inside it share its settings. */
interface RouteGroup extends RouteSettings {
  from: number;
  to: number;
}

/**
 * Finds routes that are registered with calls on a router:
 *
 *   Route::get('/orders/{id}', [OrderController::class, 'show']);      // Laravel
 *   $router->post('orders', 'OrderController@store');                  // Lumen
 *   $app->get('/orders/{id}', ShowOrder::class);                       // Slim
 *   $routes->get('orders', 'Orders::index');                           // CodeIgniter
 *   $r->addRoute('GET', '/orders', 'list_orders');                     // FastRoute
 */
export class PhpRouterRules {
  constructor(
    private readonly project: PhpProject,
    private readonly callables: PhpCallableResolver,
  ) {}

  find(file: PhpFile): EntrypointCandidate[] {
    const chains = readCallChains(file.code, (receiver) => receiver === "Route" || ROUTER_VARIABLE.test(receiver));
    const groups = chains.flatMap((chain) => this.readGroup(chain));
    return chains.flatMap((chain) => this.readRoutes(file, chain, groups));
  }

  private readGroup(chain: CallChain): RouteGroup[] {
    const group = findCall(chain, "group");
    if (!group) return [];

    const chained = this.settingsOf(chain);
    const written = this.settingsInArgument(group.arguments[0] ?? "");
    return [
      {
        from: group.open,
        to: group.close,
        prefix: joinRoutePath(chained.prefix, written.prefix),
        controller: chained.controller ?? written.controller,
      },
    ];
  }

  /** What the first argument of `group(...)` says: Slim passes the prefix, Laravel an array of settings (or only the closure). */
  private settingsInArgument(argument: string): RouteSettings {
    if (/^["']/.test(argument)) return { prefix: firstStringLiteral(argument) ?? "", controller: null };
    if (!/^(\[|array\s*\()/.test(argument)) return { prefix: "", controller: null };
    return {
      prefix: /["']prefix["']\s*=>\s*(["'])(.*?)\1/.exec(argument)?.[2] ?? "",
      controller: /["']controller["']\s*=>\s*\\?([\w\\]+)::class/.exec(argument)?.[1] ?? null,
    };
  }

  /** The settings written in the chain itself: `->prefix('admin')` and `->controller(X::class)`. */
  private settingsOf(chain: CallChain): RouteSettings {
    const prefix = findCall(chain, "prefix");
    const controller = findCall(chain, "controller");
    return {
      prefix: prefix ? (firstStringLiteral(prefix.arguments[0] ?? "") ?? "") : "",
      controller: controller ? (/\\?([\w\\]+)::class/.exec(controller.arguments[0] ?? "")?.[1] ?? null) : null,
    };
  }

  private readRoutes(file: PhpFile, chain: CallChain, groups: RouteGroup[]): EntrypointCandidate[] {
    const call = findCall(chain, ...VERB_CALLS, ...VERBS_FIRST_CALLS, ...RESOURCE_CALLS);
    if (!call) return [];

    const verbsFirst = VERBS_FIRST_CALLS.includes(call.name);
    const [pathArgument, actionArgument] = verbsFirst ? call.arguments.slice(1) : call.arguments;
    // `$app->get('service')` reads a container and `$request->get('page', 1)` reads input: a route has a path and a handler.
    if (!pathArgument || !actionArgument || !/^["']/.test(pathArgument)) return [];

    const settings = this.settingsAround(file, chain, groups);
    const path = joinRoutePath(settings.prefix, firstStringLiteral(pathArgument) ?? "");

    if (RESOURCE_CALLS.includes(call.name)) return this.resourceRoutes(file, chain, call, path, actionArgument);

    const verbs = verbsFirst ? this.wordsOf(call.arguments[0]).join("|") : call.name === "any" ? "ANY" : call.name;
    const handler = this.callables.resolve(file, actionArgument, call.open, settings.controller);
    return [this.entrypoint(`${verbs.toUpperCase()} ${path}`, file, call, handler)];
  }

  /** Prefix and controller of a route: from the groups around it (outermost first), then from its own chain. */
  private settingsAround(file: PhpFile, chain: CallChain, groups: RouteGroup[]): RouteSettings {
    const around = groups.filter((group) => group.from < chain.offset && chain.offset < group.to).sort((left, right) => left.from - right.from);
    const own = this.settingsOf(chain);
    // Laravel serves everything in routes/api.php under /api.
    const filePrefix = chain.receiver === "Route" && /(^|\/)routes\/api\.php$/.test(file.source.path) ? "api" : "";
    return {
      prefix: joinRoutePath(filePrefix, ...around.map((group) => group.prefix), own.prefix),
      controller: own.controller ?? around.findLast((group) => group.controller)?.controller ?? null,
    };
  }

  /** `Route::resource('photos', PhotoController::class)->only(['index', 'show'])`: one route per controller method. */
  private resourceRoutes(file: PhpFile, chain: CallChain, call: ChainCall, path: string, controller: string): EntrypointCandidate[] {
    const only = findCall(chain, "only");
    const except = findCall(chain, "except");
    const wanted = RESOURCE_ROUTES.filter(
      (route) =>
        !(call.name === "apiResource" && PAGES_OF_FORMS.includes(route.method)) &&
        (!only || this.wordsOf(only.arguments.join(",")).includes(route.method)) &&
        !(except && this.wordsOf(except.arguments.join(",")).includes(route.method)),
    );

    const className = /\\?([\w\\]+)::class/.exec(controller)?.[1] ?? firstStringLiteral(controller) ?? "";
    const declared = this.project.resolveClass(file, className);
    if (!declared) return [this.entrypoint(`RESOURCE ${path}`, file, call, null)];

    return wanted.flatMap((route) => {
      const method = declared.file.method(declared.type, route.method);
      if (!method) return [];
      const handler = { file: declared.file.source, line: method.line, symbol: `${declared.type.name}.${method.name}` };
      return [this.entrypoint(`${route.verb} ${joinRoutePath(path, route.path)}`, file, call, handler)];
    });
  }

  private wordsOf(text: string): string[] {
    return text.match(/\w+/g) ?? [];
  }

  /** The entrypoint is where the handler code lives; when that is unknown or a closure, it is the registration line. */
  private entrypoint(name: string, registeredIn: PhpFile, call: ChainCall, handler: PhpHandler | null): EntrypointCandidate {
    const registrationLine = registeredIn.code.lineAt(call.open);
    const common = { kind: "http" as const, name, details: null, source: "rules" as const };
    if (!handler) return { ...common, file: registeredIn.source.path, line: registrationLine, symbol: null, registration: null };
    return {
      ...common,
      file: handler.file.path,
      line: handler.line,
      symbol: handler.symbol,
      registration: { file: registeredIn.source.path, line: registrationLine },
    };
  }
}
