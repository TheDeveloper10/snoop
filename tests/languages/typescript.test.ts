import { describe, expect, test } from "bun:test";
import { codebaseOf, dependenciesOf, describeEntrypoints, entrypointsOf, loadSampleProject } from "../support/codebase";

describe("TypeScript rules on the sample project", () => {
  const codebase = loadSampleProject();

  test("finds Express routes with their mount prefix, at their handler", () => {
    expect(describeEntrypoints(codebase).filter((line) => line.includes("ts-catalog/"))).toEqual([
      "database productRepository.ts (database layer) @ ts-catalog/src/db/productRepository.ts:7",
      "http GET /products/:id @ ts-catalog/src/controllers/productController.ts:10",
      "http GET /products/search @ ts-catalog/src/controllers/productController.ts:5",
      "http POST /admin/backup @ ts-catalog/src/routes/admin.ts:16",
      "http POST /products/import @ ts-catalog/src/controllers/productController.ts:19",
    ]);
  });

  test("remembers where a route is registered", () => {
    const search = entrypointsOf(codebase).find((entrypoint) => entrypoint.name === "GET /products/search")!;
    expect(search.registration).toEqual({ file: "ts-catalog/src/routes/products.ts", line: 6 });
  });

  test("resolves a tsconfig path alias through a barrel file to the real module", () => {
    // productController imports { productService } from "@/services", whose index.ts re-exports it.
    expect(dependenciesOf(codebase, "ts-catalog/src/controllers/productController.ts")).toEqual([
      "ts-catalog/src/services/productService.ts",
    ]);
  });
});

describe("TypeScript rules for other frameworks", () => {
  test("NestJS controllers, resolvers, gateways and cron jobs", () => {
    const codebase = codebaseOf({
      "src/users.controller.ts": `import { Controller, Get, Post, Body, Param } from "@nestjs/common";

@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get(":id")
  findOne(@Param("id") id: string) {}

  @Post()
  @UseGuards(AuthGuard)
  async create(@Body() dto: CreateUserDto) {}

  @MessagePattern("user.created")
  onCreated(payload: unknown) {}
}
`,
      "src/users.resolver.ts": `@Resolver()
export class UsersResolver {
  @Query(() => [User])
  users() {}

  @Cron("0 * * * *")
  refresh() {}
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "graphql @Query(() => [User]) UsersResolver.users @ src/users.resolver.ts:4",
      "http GET /users/:id @ src/users.controller.ts:8",
      "http POST /users @ src/users.controller.ts:12",
      'message-consumer @MessagePattern("user.created") UsersController.onCreated @ src/users.controller.ts:15',
      'scheduled-job @Cron("0 * * * *") UsersResolver.refresh @ src/users.resolver.ts:7',
    ]);
  });

  test("file-convention routes: Next.js app router, pages API, server actions", () => {
    const codebase = codebaseOf({
      "app/api/orders/[id]/route.ts": "export async function GET(request: Request) {}\nexport const DELETE = async () => {};\n",
      "pages/api/login.ts": "export default async function handler(req, res) {}\n",
      "app/actions.ts": '"use server";\n\nexport async function deleteAccount(id: string) {}\n',
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "http ANY /api/login @ pages/api/login.ts:1",
      "http DELETE /api/orders/[id] @ app/api/orders/[id]/route.ts:2",
      "http GET /api/orders/[id] @ app/api/orders/[id]/route.ts:1",
      "http server action deleteAccount @ app/actions.ts:3",
    ]);
  });

  test("does not mistake API clients and map lookups for routes", () => {
    const codebase = codebaseOf({
      "src/client.ts": `import axios from "axios";

export async function load(api, cache: Map<string, string>) {
  await axios.get("/users", { params: { page: 1 } });
  await api.post("/orders", { item: 1 });
  cache.get("/key");
  router.push("/home");
}
`,
    });
    expect(describeEntrypoints(codebase)).toEqual([]);
  });

  test("serverless handlers, CLI commands, queue workers and fastify route objects", () => {
    const codebase = codebaseOf({
      "src/lambda.ts": "export const handler = async (event) => ({ statusCode: 200 });\n",
      "src/cli.ts": 'import { Command } from "commander";\nconst program = new Command();\nprogram.command("sync <dir>").action(run);\n',
      "src/worker.ts": 'import { Worker } from "bullmq";\nnew Worker("emails", async (job) => {});\n',
      "src/routes.ts": `import fastify from "fastify";
const server = fastify();
server.route({
  method: "PUT",
  url: "/items/:id",
  handler: updateItem,
});
async function updateItem(request, reply) {}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "cli command sync @ src/cli.ts:3",
      "http PUT /items/:id @ src/routes.ts:8",
      "message-consumer queue worker emails @ src/worker.ts:2",
      "serverless serverless handler @ src/lambda.ts:1",
    ]);
  });

  test("resolves relative imports, .js specifiers, index files and require()", () => {
    const codebase = codebaseOf({
      "src/app.ts": `import { a } from "./lib/a.js";
import helpers from "./helpers";
const legacy = require("../legacy/db");
import "express";
`,
      "src/lib/a.ts": "export const a = 1;\n",
      "src/helpers/index.ts": "export default {};\n",
      "legacy/db.js": "module.exports = {};\n",
    });

    expect(dependenciesOf(codebase, "src/app.ts")).toEqual(["legacy/db.js", "src/helpers/index.ts", "src/lib/a.ts"]);
  });
});
