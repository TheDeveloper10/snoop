import type { SourceFile } from "../../domain/SourceFile";
import { joinRoutePath } from "../shared/CodeText";
import type { TsProject } from "./TsProject";

/**
 * Express-style routers get their URL prefix where they are mounted, usually in another file:
 *
 *   app.use("/products", productRouter)     // server.ts
 *   productRouter.get("/search", ...)       // routes/products.ts  ->  GET /products/search
 *
 * This class finds the mounts, so routes can be reported with their full path.
 */
export class TsRouteMounts {
  /** Router file -> where and under which path it is mounted. */
  private readonly mounts = new Map<SourceFile, { path: string; mountedIn: SourceFile }>();

  constructor(project: TsProject) {
    for (const file of project.allFiles) {
      for (const match of file.code.matches(/\.use\(\s*(["'`])(\/[^"'`]*)\1\s*,/g)) {
        const callArguments = file.code.callArguments(match.index + match[0].indexOf("("));
        const router = callArguments[callArguments.length - 1] ?? "";

        const inlineRequire = /^require\(\s*["']([^"']+)["']\s*\)/.exec(router);
        const binding = file.bindings.get(/^[\w$]+/.exec(router)?.[0] ?? "");
        const routerFiles = inlineRequire
          ? project.resolveImport(file.source, inlineRequire[1], "*")
          : binding
            ? project.resolveImport(file.source, binding.specifier, binding.importedName === "*" ? "*" : [binding.importedName])
            : [];
        for (const routerFile of routerFiles) {
          if (!this.mounts.has(routerFile)) this.mounts.set(routerFile, { path: match[2], mountedIn: file.source });
        }
      }
    }
  }

  /** The URL prefix of the routes declared in a file, "" when the file's router is not mounted under a path. */
  prefixOf(file: SourceFile, visited = new Set<SourceFile>()): string {
    const mount = this.mounts.get(file);
    if (!mount || visited.has(file)) return "";
    visited.add(file);
    return joinRoutePath(this.prefixOf(mount.mountedIn, visited), mount.path);
  }
}
