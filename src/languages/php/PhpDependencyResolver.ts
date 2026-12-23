import { DependencySet, type FileDependency } from "../LanguageSupport";
import type { PhpFile } from "./PhpFile";
import type { PhpProject } from "./PhpProject";

/** A base type with more sub-types than this is too generic to follow. */
const MAX_SUB_TYPES_TO_FOLLOW = 5;

const INCLUDE_STATEMENT = /(?<![\w$>:])(?:require|include)(?:_once)?\b\s*\(?([^;]+);/g;
const STRING_LITERAL = /(["'])((?:\\.|(?!\1).)*)\1/g;
/** `\App\Support\Money::of(...)`: a class used by its full name, without an import. */
const FULLY_QUALIFIED_NAME = /(?<![\w\\])\\([A-Za-z_]\w*(?:\\[A-Za-z_]\w*)+)/g;

/** Laravel and CodeIgniter: `view('orders.show')`. */
const VIEW_CALL = /(?:\bview|\bView::make|->view)\(\s*(["'])([\w.\-/]+)\1/g;
/** Symfony: `$this->render('orders/show.html.twig')`. */
const TWIG_RENDER_CALL = /\brender\w*\(\s*(["'])([^"']+\.twig)\1/g;
/** Blade templates name other templates: `@include('partials.menu')`. */
const BLADE_DIRECTIVE = /@(?:include|extends|component|each)\(\s*(["'])([\w.\-/]+)\1/g;

/** Finds the files a PHP file depends on. */
export class PhpDependencyResolver {
  constructor(private readonly project: PhpProject) {}

  resolve(file: PhpFile): FileDependency[] {
    const dependencies = new DependencySet(file.source);
    this.addImports(file, dependencies);
    this.addFullyQualifiedNames(file, dependencies);
    this.addTypesOfSameNamespace(file, dependencies); // visible without an import
    this.addImplementations(file, dependencies);
    this.addIncludedFiles(file, dependencies);
    this.addTemplates(file, dependencies);
    return dependencies.toList();
  }

  private addImports(file: PhpFile, dependencies: DependencySet): void {
    for (const phpImport of file.imports) {
      dependencies.add(this.project.typeNamed(phpImport.name)?.file.source, `imported ${phpImport.name}`, [phpImport.alias]);
    }
  }

  private addFullyQualifiedNames(file: PhpFile, dependencies: DependencySet): void {
    for (const match of file.code.matches(FULLY_QUALIFIED_NAME)) {
      const simpleName = match[1].split("\\").pop()!;
      dependencies.add(this.project.typeNamed(match[1])?.file.source, `uses ${match[1]}`, [simpleName]);
    }
  }

  private addTypesOfSameNamespace(file: PhpFile, dependencies: DependencySet): void {
    if (file.types.length === 0) return; // a script without a namespace does not share one with all the others
    for (const candidate of this.project.filesInNamespace(file.namespace)) {
      const mentioned = candidate.types.filter((type) => file.identifiers.has(type.name)).map((type) => type.name);
      if (mentioned.length > 0) dependencies.add(candidate.source, `same namespace, uses ${mentioned[0]}`, mentioned);
    }
  }

  /**
   * Callers usually depend on an interface (dependency injection), while the code that runs
   * is in the class that implements it. So an interface or abstract class pulls in its sub-types.
   */
  private addImplementations(file: PhpFile, dependencies: DependencySet): void {
    for (const type of file.types) {
      if (type.kind !== "interface" && !type.isAbstract) continue;
      const subTypeFiles = this.project.filesExtending(type.name);
      if (subTypeFiles.length > MAX_SUB_TYPES_TO_FOLLOW) continue;
      for (const subTypeFile of subTypeFiles) dependencies.add(subTypeFile.source, `implements ${type.name}`);
    }
  }

  /** `require __DIR__ . '/../lib/db.php';` */
  private addIncludedFiles(file: PhpFile, dependencies: DependencySet): void {
    for (const match of file.code.matches(INCLUDE_STATEMENT)) {
      const expression = match[1];
      const path = [...expression.matchAll(STRING_LITERAL)].pop()?.[2];
      if (!path || !/[\w-]+\.\w+$/.test(path)) continue; // no file name: the path is built at run time

      const beside = this.normalize(`${file.source.directory}/${"../".repeat(this.foldersUp(expression))}${path}`);
      const exact = this.project.fileAtAbsolutePath(beside);
      if (exact) {
        dependencies.add(exact, `included ${path}`);
        continue;
      }
      // The start of the path is a variable or a constant: the file is found when only one fits the rest.
      const fitting = this.project.filesEndingWith(path.replace(/^(\.{0,2}\/)+/, ""));
      if (fitting.length === 1) dependencies.add(fitting[0], `included ${path}`);
    }
  }

  /** How many folders above the file's own folder a path starts: one for `dirname(__DIR__)`, two for `dirname(__DIR__, 2)`. */
  private foldersUp(expression: string): number {
    const calls = expression.match(/\bdirname\(/g)?.length ?? 0;
    const extraLevels = Number(/\bdirname\(\s*__(?:DIR|FILE)__\s*,\s*(\d+)/.exec(expression)?.[1] ?? 1) - 1;
    const startsAtFile = expression.includes("__FILE__") ? 1 : 0; // dirname(__FILE__) is the file's own folder
    return Math.max(calls + extraLevels - startsAtFile, 0);
  }

  private addTemplates(file: PhpFile, dependencies: DependencySet): void {
    for (const match of file.code.matches(VIEW_CALL)) this.addView(match[2], dependencies);
    for (const match of file.code.matches(TWIG_RENDER_CALL)) {
      const template = match[2].replace(/^@\w+\//, ""); // "@Shop/order.html.twig" names a bundle
      for (const candidate of this.project.filesEndingWith(`templates/${template}`)) dependencies.add(candidate, `renders ${match[2]}`);
    }
    if (file.source.path.endsWith(".blade.php")) {
      // Blade directives are outside <?php ?>, so they are read from the original text.
      for (const match of file.source.content.matchAll(BLADE_DIRECTIVE)) this.addView(match[2], dependencies);
    }
  }

  /** "orders.show" -> resources/views/orders/show.blade.php (Laravel) or app/Views/orders/show.php (CodeIgniter). */
  private addView(name: string, dependencies: DependencySet): void {
    const path = name.replace(/\./g, "/");
    for (const candidate of [`views/${path}.blade.php`, `views/${path}.php`, `Views/${path}.php`]) {
      const found = this.project.filesEndingWith(candidate);
      for (const view of found) dependencies.add(view, `renders the view ${name}`);
      if (found.length > 0) return;
    }
  }

  /** "/app/public/../lib/db.php" -> "/app/lib/db.php" */
  private normalize(path: string): string {
    const segments: string[] = [];
    for (const segment of path.split("/")) {
      if (segment === "..") segments.pop();
      else if (segment !== ".") segments.push(segment);
    }
    return segments.join("/");
  }
}
