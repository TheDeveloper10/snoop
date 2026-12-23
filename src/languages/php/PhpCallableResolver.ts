import type { SourceFile } from "../../domain/SourceFile";
import type { PhpFile } from "./PhpFile";
import type { PhpProject } from "./PhpProject";

/** The code a route or hook runs, found in the project. */
export interface PhpHandler {
  file: SourceFile;
  line: number;
  /** For example "OrderController.show". */
  symbol: string;
}

interface NamedCallable {
  /** null for a plain function. */
  className: string | null;
  method: string;
}

const CLOSURE = /^(?:static\s+)?(?:function\b|fn\b)/;
/** `[OrderController::class, 'show']`, `array($this, 'show')` */
const ARRAY_CALLABLE = /^(?:\[|array\s*\()\s*(\$this|__CLASS__|\\?[\w\\]+(?:::class)?)\s*,\s*(["'])(\w+)\2/;
/** Lumen and old Laravel: `['middleware' => 'auth', 'uses' => 'OrderController@show']` */
const USES_ENTRY = /["']uses["']\s*=>\s*(["'][^"']+["'])/;
/** Slim: `OrderController::class . ':show'` */
const CLASS_AND_METHOD_SUFFIX = /^(\\?[\w\\]+)::class\s*\.\s*(["']):{1,2}(\w+)\2$/;
/** An invokable class: `ShowOrder::class` */
const CLASS_ONLY = /^(\\?[\w\\]+)::class$/;
/** 'OrderController@show' (Laravel), 'OrderController:show' (Slim), 'Orders::show' (CodeIgniter) */
const CLASS_AND_METHOD_STRING = /^(["'])(\\?[\w\\]+?)(?:@|::?)(\w+)\1$/;
const NAME_STRING = /^(["'])(\w+)\1$/;
const REFERS_TO_OWN_CLASS = /^(\$this|__CLASS__|self|static)$/;

/**
 * Finds the code behind a PHP callable, as it is written where a route or a hook is registered.
 * Returns null for a closure (the code is right there) and for a callable that cannot be found.
 */
export class PhpCallableResolver {
  constructor(private readonly project: PhpProject) {}

  /**
   * @param offset where the callable is written; `$this` means the class around that place.
   * @param defaultClass the class a bare method name belongs to, e.g. inside `Route::controller(X::class)->group(...)`.
   */
  resolve(file: PhpFile, expression: string, offset: number, defaultClass: string | null = null): PhpHandler | null {
    const callable = this.read(expression.trim(), defaultClass);
    if (!callable) return null;
    if (callable.className === null) return this.findFunction(file, callable.method);

    const ownType = REFERS_TO_OWN_CLASS.test(callable.className) ? file.typeAt(offset) : null;
    const declared = ownType ? { file, type: ownType } : this.project.resolveClass(file, callable.className);
    if (!declared) return null;

    // A method that the class inherits is not in its file: then the entrypoint is the class.
    const method = declared.file.method(declared.type, callable.method);
    return { file: declared.file.source, line: method?.line ?? declared.type.line, symbol: `${declared.type.name}.${callable.method}` };
  }

  private read(expression: string, defaultClass: string | null): NamedCallable | null {
    if (CLOSURE.test(expression)) return null;

    const uses = USES_ENTRY.exec(expression);
    if (uses) return this.read(uses[1], defaultClass);

    const arrayCallable = ARRAY_CALLABLE.exec(expression);
    if (arrayCallable) return { className: arrayCallable[1].replace(/::class$/, ""), method: arrayCallable[3] };

    const withSuffix = CLASS_AND_METHOD_SUFFIX.exec(expression);
    if (withSuffix) return { className: withSuffix[1], method: withSuffix[3] };

    const classOnly = CLASS_ONLY.exec(expression);
    if (classOnly) return { className: classOnly[1], method: "__invoke" };

    const classAndMethod = CLASS_AND_METHOD_STRING.exec(expression);
    if (classAndMethod) return { className: classAndMethod[2], method: classAndMethod[3] };

    const name = NAME_STRING.exec(expression);
    if (name) return { className: defaultClass, method: name[2] };
    return null;
  }

  /** A function by name: in the same file first, then anywhere when only one file declares it. */
  private findFunction(file: PhpFile, name: string): PhpHandler | null {
    const declaringFiles = this.project.filesDeclaringFunction(name);
    const declaringFile = file.functionNamed(name) ? file : declaringFiles.length === 1 ? declaringFiles[0] : undefined;
    const declared = declaringFile?.functionNamed(name);
    return declaringFile && declared ? { file: declaringFile.source, line: declared.line, symbol: name } : null;
  }
}
