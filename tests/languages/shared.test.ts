import { describe, expect, test } from "bun:test";
import { AnnotationScanner } from "../../src/languages/shared/AnnotationScanner";
import { CodeText, firstStringLiteral, joinRoutePath } from "../../src/languages/shared/CodeText";

describe("CodeText", () => {
  test("blanks out comments but keeps offsets, lines and strings", () => {
    const source = 'a := "http://x" // trailing\n/* block\n comment */ b := 1\n';
    const code = new CodeText(source);

    expect(code.text.length).toBe(source.length);
    expect(code.text).toContain('"http://x"');
    expect(code.text).not.toContain("trailing");
    expect(code.text).not.toContain("comment");
    expect(code.lineAt(code.text.indexOf("b :="))).toBe(3);
  });

  test("splits call arguments on top-level commas only", () => {
    const code = new CodeText('route("/a,b", wrap(first, second), func(x, y) { return [x, y] })');
    expect(code.callArguments(code.text.indexOf("("))).toEqual([
      '"/a,b"',
      "wrap(first, second)",
      "func(x, y) { return [x, y] }",
    ]);
  });

  test("helpers", () => {
    expect(joinRoutePath("/api/", "/users/", "{id}")).toBe("/api/users/{id}");
    expect(joinRoutePath("", "")).toBe("/");
    expect(firstStringLiteral('value = "/x", other = "y"')).toBe("/x");
    expect(firstStringLiteral("no literal")).toBeNull();
  });
});

describe("AnnotationScanner", () => {
  test("groups annotations with the declaration that follows them", () => {
    const code = new CodeText(`
      @RestController
      @RequestMapping("/users")
      public class UserController {
        @GetMapping(value = "/{id}", produces = "application/json")
        public User get(@PathVariable long id) { return null; }
        String contact = "admin@example.com";
      }`);
    const declarations = new AnnotationScanner().scan(code);

    expect(declarations[0].annotations.map((annotation) => annotation.name)).toEqual(["RestController", "RequestMapping"]);
    expect(declarations[0].declaration.trim()).toBe("public class UserController");
    expect(declarations[1].annotations[0]).toEqual({ name: "GetMapping", arguments: 'value = "/{id}", produces = "application/json"' });
    expect(declarations[1].declaration).toStartWith("public User get(");
    expect(declarations.flatMap((declaration) => declaration.annotations).map((annotation) => annotation.name)).not.toContain("example");
  });
});
