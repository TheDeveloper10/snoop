import type { EntrypointCandidate, EntrypointKind } from "../../domain/Entrypoint";
import { findAnnotation, type Annotation } from "../shared/AnnotationScanner";
import { firstStringLiteral, joinRoutePath } from "../shared/CodeText";
import type { JavaAnnotatedMethod, JavaFile, JavaType } from "./JavaFile";

/** Spring MVC / WebFlux and Micronaut mapping annotations -> HTTP method. */
const HTTP_MAPPINGS: Record<string, string> = {
  GetMapping: "GET", PostMapping: "POST", PutMapping: "PUT", DeleteMapping: "DELETE", PatchMapping: "PATCH",
  Get: "GET", Post: "POST", Put: "PUT", Delete: "DELETE", Patch: "PATCH",
};

/** JAX-RS (Jersey, RESTEasy, Quarkus) marks the HTTP method with a bare annotation. */
const JAX_RS_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"];

/** Method annotations that make a method an entrypoint of another kind. */
const OTHER_METHOD_ANNOTATIONS: Record<string, EntrypointKind> = {
  KafkaListener: "message-consumer", RabbitListener: "message-consumer", JmsListener: "message-consumer",
  SqsListener: "message-consumer", StreamListener: "message-consumer", PulsarListener: "message-consumer",
  Scheduled: "scheduled-job", Schedules: "scheduled-job",
  QueryMapping: "graphql", MutationMapping: "graphql", SubscriptionMapping: "graphql", SchemaMapping: "graphql",
  DgsQuery: "graphql", DgsMutation: "graphql", DgsSubscription: "graphql", DgsData: "graphql",
  MessageMapping: "websocket", SubscribeMapping: "websocket", OnMessage: "websocket",
};

const REPOSITORY_ANNOTATIONS = ["Repository", "Mapper", "RepositoryRestResource"];
const REPOSITORY_BASE_TYPE = /(Jpa|Crud|ListCrud|PagingAndSorting|Mongo|ReactiveCrud|ReactiveMongo|R2dbc|Elasticsearch|Cassandra)Repository$/;
const DATABASE_API =
  /\b(JdbcTemplate|NamedParameterJdbcTemplate|JdbcClient|EntityManager|MongoTemplate|DSLContext|SqlSession)\b|\.(createQuery|createNativeQuery|prepareStatement|prepareCall|createStatement|executeQuery|executeUpdate)\(/;

/** Deterministic rules that find entrypoints in Java code. */
export class JavaEntrypointRules {
  find(file: JavaFile): EntrypointCandidate[] {
    return [
      ...file.annotatedMethods.flatMap((method) => this.fromAnnotatedMethod(file, method)),
      ...file.types.flatMap((type) => this.fromType(file, type)),
      ...this.findMainMethod(file),
      ...this.findDatabaseLayer(file),
    ];
  }

  private fromAnnotatedMethod(file: JavaFile, method: JavaAnnotatedMethod): EntrypointCandidate[] {
    const ownerAnnotations = method.owner?.annotations ?? [];
    if (findAnnotation(ownerAnnotations, "FeignClient", "RegisterRestClient")) return []; // an HTTP client, not a server

    const route = this.readRoute(method.annotations, ownerAnnotations);
    if (route) return [this.entrypoint(file, "http", route, method.line, this.symbolOf(method))];

    for (const annotation of method.annotations) {
      const kind = OTHER_METHOD_ANNOTATIONS[annotation.name];
      if (!kind) continue;
      const summary = annotation.arguments.replace(/\s+/g, " ").trim().slice(0, 80);
      const name = `@${annotation.name}${summary ? `(${summary})` : ""} ${this.symbolOf(method)}`;
      return [this.entrypoint(file, kind, name, method.line, this.symbolOf(method))];
    }
    return [];
  }

  /** Returns e.g. "GET /users/{id}" when the annotations describe an HTTP route. */
  private readRoute(methodAnnotations: Annotation[], ownerAnnotations: Annotation[]): string | null {
    const requestMapping = findAnnotation(methodAnnotations, "RequestMapping");
    // Micronaut's short @Get/@Delete only count inside a @Controller: MyBatis uses the same names for SQL.
    const isController = Boolean(findAnnotation(ownerAnnotations, "Controller"));
    const shortMapping = methodAnnotations.find(
      (annotation) => annotation.name in HTTP_MAPPINGS && (annotation.name.endsWith("Mapping") || isController),
    );
    const jaxRsMethod = methodAnnotations.find((annotation) => JAX_RS_METHODS.includes(annotation.name));

    if (requestMapping || shortMapping) {
      const base = findAnnotation(ownerAnnotations, "RequestMapping", "Controller");
      const mapping = (requestMapping ?? shortMapping)!;
      const verb = requestMapping
        ? [...requestMapping.arguments.matchAll(/RequestMethod\.(\w+)/g)].map((match) => match[1]).join("|") || "ANY"
        : HTTP_MAPPINGS[shortMapping!.name];
      return `${verb} ${joinRoutePath(this.pathOf(base), this.pathOf(mapping))}`;
    }
    if (jaxRsMethod) {
      const base = findAnnotation(ownerAnnotations, "Path");
      const path = findAnnotation(methodAnnotations, "Path");
      return `${jaxRsMethod.name} ${joinRoutePath(this.pathOf(base), this.pathOf(path))}`;
    }
    return null;
  }

  private pathOf(annotation: Annotation | undefined): string {
    return annotation ? (firstStringLiteral(annotation.arguments) ?? "") : "";
  }

  /** Entrypoints that are recognised by what a class extends or how it is annotated. */
  private fromType(file: JavaFile, type: JavaType): EntrypointCandidate[] {
    const extendsAny = (pattern: RegExp) => type.superTypes.some((superType) => pattern.test(superType));

    if (extendsAny(/^(HttpServlet|GenericServlet)$/)) {
      const path = this.pathOf(findAnnotation(type.annotations, "WebServlet"));
      return this.methodsMatching(file, type, /\bvoid\s+(doGet|doPost|doPut|doDelete|doPatch|service)\s*\(/g).map(
        ({ name, line }) => {
          const verb = name === "service" ? "ANY" : name.slice(2).toUpperCase();
          return this.entrypoint(file, "http", `${verb} ${path || `(servlet ${type.name})`}`, line, `${type.name}.${name}`);
        },
      );
    }
    if (extendsAny(/ImplBase$/) || findAnnotation(type.annotations, "GrpcService")) {
      const rpc = /\bpublic\s+(?:void|StreamObserver<[^>]*>)\s+(\w+)\s*\([^)]*StreamObserver/g;
      return this.methodsMatching(file, type, rpc).map(({ name, line }) =>
        this.entrypoint(file, "grpc", `gRPC ${type.name}/${name}`, line, `${type.name}.${name}`),
      );
    }
    if (findAnnotation(type.annotations, "Command") || extendsAny(/^(CommandLineRunner|ApplicationRunner)$/)) {
      const run = this.methodsMatching(file, type, /\b(?:void|Integer|int)\s+(run|call)\s*\(/g)[0];
      return [this.entrypoint(file, "cli", `command ${type.name}`, run?.line ?? type.line, `${type.name}.${run?.name ?? "run"}`)];
    }
    if (findAnnotation(type.annotations, "ServerEndpoint")) {
      const path = this.pathOf(findAnnotation(type.annotations, "ServerEndpoint"));
      return [this.entrypoint(file, "websocket", `websocket ${path}`, type.line, type.name)];
    }
    return [];
  }

  /** Methods of one type whose signature matches the pattern (first capture group = method name). */
  private methodsMatching(file: JavaFile, type: JavaType, pattern: RegExp): Array<{ name: string; line: number }> {
    return file.code
      .matches(pattern)
      .filter((match) => file.typeAt(match.index) === type)
      .map((match) => ({ name: match[1], line: file.code.lineAt(match.index) }));
  }

  private findMainMethod(file: JavaFile): EntrypointCandidate[] {
    const main = /\bpublic\s+static\s+void\s+main\s*\(/.exec(file.code.text);
    if (!main) return [];
    const owner = file.typeAt(main.index)?.name ?? "Main";
    return [this.entrypoint(file, "main", `main (${owner})`, file.code.lineAt(main.index), `${owner}.main`)];
  }

  private findDatabaseLayer(file: JavaFile): EntrypointCandidate[] {
    const type = file.primaryType;
    if (!type) return [];
    const isRepository =
      Boolean(findAnnotation(type.annotations, ...REPOSITORY_ANNOTATIONS)) ||
      type.superTypes.some((superType) => REPOSITORY_BASE_TYPE.test(superType)) ||
      DATABASE_API.test(file.code.text);
    return isRepository ? [this.entrypoint(file, "database", `${type.name} (database layer)`, type.line, type.name)] : [];
  }

  private symbolOf(method: JavaAnnotatedMethod): string {
    return method.owner ? `${method.owner.name}.${method.name}` : method.name;
  }

  private entrypoint(file: JavaFile, kind: EntrypointKind, name: string, line: number, symbol: string): EntrypointCandidate {
    return { kind, name, file: file.source.path, line, symbol, registration: null, details: null, source: "rules" };
  }
}
