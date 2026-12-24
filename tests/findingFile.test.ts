import { describe, expect, test } from "bun:test";
import { FindingFileResolver } from "../src/domain/FindingFileResolver";
import { codebaseOf } from "./support/codebase";

const codebase = codebaseOf({
  "shop/src/api/orders.ts": "",
  "shop/src/api/users.ts": "",
  "shop/src/db/users.ts": "",
  "shop/sql/4-decks/3-procedures.sql": "",
  "billing/src/api/orders.ts": "",
});
const resolver = new FindingFileResolver();
const filesRead = ["shop/src/api/orders.ts", "shop/src/api/users.ts"].map((path) => codebase.fileAt(path)!);
const resolve = (path: string, read = filesRead) => resolver.resolve(path, read, codebase)?.path;

describe("FindingFileResolver", () => {
  test("a path that is exactly right is taken as it is", () => {
    expect(resolve("shop/src/db/users.ts")).toBe("shop/src/db/users.ts");
  });

  test("backslashes, another case, a leading ./ and a line number are corrected", () => {
    expect(resolve(".\\Shop\\src\\DB\\Users.ts")).toBe("shop/src/db/users.ts");
    expect(resolve("shop/src/db/users.ts:12-20")).toBe("shop/src/db/users.ts");
  });

  test("folders that are missing or too many at the start are corrected", () => {
    expect(resolve("src/db/users.ts")).toBe("shop/src/db/users.ts");
    expect(resolve("C:/work/projects/shop/src/db/users.ts")).toBe("shop/src/db/users.ts");
  });

  test("a folder left out in the middle is corrected when only one file has that name", () => {
    expect(resolve("shop/sql/3-procedures.sql")).toBe("shop/sql/4-decks/3-procedures.sql");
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
