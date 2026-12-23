import type { LanguageRegistry } from "../languages/LanguageRegistry";
import type { Codebase } from "./Codebase";
import type { Finding } from "./Finding";

/**
 * Builds the line-independent identifier of a finding:
 *
 *   namespace/class/method/group      e.g.  com.acme.orders/orderrepository/findbystatus/sql-injection
 *
 * Two findings with the same identifier describe the same flaw, no matter which entrypoint
 * led to it, which lines were quoted or how the text was worded. Line numbers are left out
 * on purpose: they change with every edit of a file.
 */
export class FindingIdentifier {
  constructor(private readonly languages: LanguageRegistry) {}

  identify(finding: Finding, codebase: Codebase): string {
    const { file, namespace, className, method } = finding.location;

    // The namespace is taken from the file itself when possible: models name packages inconsistently.
    const sourceFile = codebase.fileAt(file);
    const reliableNamespace = sourceFile ? this.languages.open(codebase).namespaceOf(sourceFile) : namespace;

    // Models sometimes answer method "UserService.create" with class null.
    const methodParts = this.simpleName(method ?? "").split(/\.|::|#/).filter(Boolean);
    const methodName = methodParts.pop() ?? "";
    const owner = className ? this.simpleName(className).split(".").pop()! : (methodParts.pop() ?? "");

    return [reliableNamespace.trim(), owner || "-", methodName || "-", finding.group].join("/").toLowerCase();
  }

  /** "func (r *Repo) Find(ctx, id)" style noise -> "Find"; "List<User>" -> "List". */
  private simpleName(name: string): string {
    return name
      .replace(/\(.*$/s, "")
      .replace(/<.*>/s, "")
      .replace(/[*&\s]/g, "");
  }
}
