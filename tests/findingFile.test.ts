import { describe, expect, test } from "bun:test";
import { FindingFileResolver } from "../src/domain/FindingFileResolver";
import { codebaseOf } from "./support/codebase";

const codebase = codebaseOf({
  "shop/src/api/orders.ts": "",
  "shop/src/api/users.ts": "",
  "shop/src/db/users.ts": "",
  "shop/sql/4-decks/3-procedures.sql": "",
  "billing/src/api/orders.ts": "",
  "shop/app/helpers/auth.ts": "",
  "shop/public/index.ts": "",
  "main.ts": "",
});
const resolver = new FindingFileResolver();
const filesRead = ["shop/src/api/orders.ts", "shop/src/api/users.ts"].map((path) => codebase.fileAt(path)!);
const resolve = (path: string, read = filesRead) => resolver.resolve(path, read, codebase)?.path;

describe("FindingFileResolver", () => {
  test("a path that is exactly right is taken as it is", () => {
    expect(resolve("shop/src/db/users.ts")).toBe("shop/src/db/users.ts");
  });

  test("backslashes, another case and a leading ./ are corrected", () => {
    expect(resolve(".\\Shop\\src\\DB\\Users.ts")).toBe("shop/src/db/users.ts");
  });

  test("line numbers and quotes around the path are taken off", () => {
    const written = [
      "shop/src/db/users.ts:12",
      "shop/src/db/users.ts:12-20",
      "shop/src/db/users.ts:12:5",
      "shop/src/db/users.ts#L12",
      "shop/src/db/users.ts#L12-L20",
      "shop/src/db/users.ts (lines 12-20)",
      "shop/src/db/users.ts (line 12)",
      "`shop/src/db/users.ts`",
      '"shop/src/db/users.ts:12"',
    ];
    for (const path of written) expect(resolve(path)).toBe("shop/src/db/users.ts");
  });

  test("folders that are missing or too many at the start are corrected", () => {
    expect(resolve("src/db/users.ts")).toBe("shop/src/db/users.ts");
    expect(resolve("C:/work/projects/shop/src/db/users.ts")).toBe("shop/src/db/users.ts");
  });

  test("folders that are left out are corrected when only one file fits", () => {
    expect(resolve("shop/sql/3-procedures.sql")).toBe("shop/sql/4-decks/3-procedures.sql");
    expect(resolve("shop/auth.ts")).toBe("shop/app/helpers/auth.ts");
    expect(resolve("auth.ts")).toBe("shop/app/helpers/auth.ts");
  });

  test("a file with the same name in other folders is another file", () => {
    expect(resolve("vendor/framework/src/auth.ts")).toBeUndefined();
    expect(resolve("shop/config/index.ts")).toBeUndefined();
    // "config/main.ts" is not "main.ts" with a folder too many; a path from outside the code is.
    expect(resolve("config/main.ts")).toBeUndefined();
    expect(resolve("/home/me/project/main.ts")).toBe("main.ts");
  });

  test("two paths in one answer are not resolved", () => {
    expect(resolve("shop/src/api/orders.ts, shop/src/db/users.ts")).toBeUndefined();
    expect(resolve("shop/src/api/orders.ts and auth.ts")).toBeUndefined();
  });

  test("of several files that fit, the one the model has read wins", () => {
    expect(resolve("src/api/orders.ts")).toBe("shop/src/api/orders.ts");
    expect(resolve("users.ts")).toBe("shop/src/api/users.ts");
  });

  test("a path that fits several files is not resolved", () => {
    expect(resolve("src/api/orders.ts", [])).toBeUndefined();
    expect(resolve("users.ts", [])).toBeUndefined();
  });

  test("an invented file is not resolved", () => {
    expect(resolve("shop/src/api/ghost.ts")).toBeUndefined();
    expect(resolve("")).toBeUndefined();
  });
});
