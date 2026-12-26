import { describe, expect, test } from "bun:test";
import { FindingTextSimilarity } from "../src/domain/FindingTextSimilarity";
import { joinAllAlike } from "../src/domain/joinAllAlike";
import { joinConnected } from "../src/domain/joinConnected";
import { findingWith } from "./support/findings";

const similarity = new FindingTextSimilarity();
const textOf = (title: string, description: string) => findingWith({ title, description });

describe("FindingTextSimilarity", () => {
  test("the same text is 1, texts without a shared word are 0", () => {
    const cookie = textOf("Session cookie lacks HttpOnly", "The cookie is set without flags.");
    const query = textOf("Empty filter builds invalid SQL", "The database rejects the statement.");

    expect(similarity.between(cookie, cookie)).toBeCloseTo(1);
    expect(similarity.between(cookie, query)).toBe(0);
  });

  test("word order, capitals, punctuation and word endings do not matter", () => {
    const first = textOf("Session cookie lacks the HttpOnly flag", "Scripts can read cookies.");
    const second = textOf("HTTPONLY flags: lacking on session cookies!", "A script reads the cookie");
    expect(similarity.between(first, second)).toBeCloseTo(1);
  });

  test("words that are in every text do not make two texts alike", () => {
    const first = textOf("The check is not in this", "It does not have any of that.");
    const second = textOf("This is not the query", "It does not have all of that.");
    expect(similarity.between(first, second)).toBe(0);
  });

  test("a text without usable words is like nothing", () => {
    expect(similarity.between(textOf("", ""), textOf("", ""))).toBe(0);
    expect(similarity.between(textOf("", ""), textOf("Session cookie", "No flags."))).toBe(0);
  });

  // Two pairs from a real run, both at the same lines of one file.
  test("one flaw told by two agents is far more alike than two flaws in one function", () => {
    const cookieFlags = textOf(
      "Session cookie lacks HttpOnly, Secure and SameSite flags",
      "CookieStorage::set calls setcookie with only name, value, expiry and path. The session cookie has no HttpOnly, Secure or SameSite flag.",
    );
    const cookieFlagsAgain = textOf(
      "Session cookie set without HttpOnly, Secure or SameSite",
      "The session cookie is created by setcookie without the HttpOnly, Secure and SameSite options, so a script can read it.",
    );
    const noOwnerCheck = textOf(
      "update_ad does not check that the user owns the ad",
      "The ad is updated by its id only. The user id is passed on but never used in the WHERE clause.",
    );
    const invalidSql = textOf(
      "Empty PATCH update builds invalid SQL statement",
      "When the request has no fields, the SET list is empty and the database rejects the statement.",
    );

    expect(similarity.between(cookieFlags, cookieFlagsAgain)).toBeGreaterThan(0.6);
    expect(similarity.between(noOwnerCheck, invalidSql)).toBeLessThan(0.3);
  });
});

describe("joinConnected", () => {
  const closeNumbers = (first: number, second: number) => Math.abs(first - second) <= 1;

  test("joins items that belong together, also through other items", () => {
    expect(joinConnected([1, 2, 3, 10, 11, 20], closeNumbers)).toEqual([[1, 2, 3], [10, 11], [20]]);
  });

  test("keeps the order of the items, in the sets and between them", () => {
    // 5 and 7 only belong together through 6, which comes last.
    expect(joinConnected([5, 20, 7, 21, 6], closeNumbers)).toEqual([[5, 7, 6], [20, 21]]);
  });

  test("gives no sets for no items", () => {
    expect(joinConnected([], closeNumbers)).toEqual([]);
  });
});

describe("joinAllAlike", () => {
  const closeNumbers = (first: number, second: number) => Math.abs(first - second) <= 1;

  test("joins only items that all belong together: nothing is joined through another item", () => {
    // 1 and 3 both belong with 2, but not with each other.
    expect(joinAllAlike([1, 2, 3, 10, 11, 20], closeNumbers)).toEqual([[1, 2], [3], [10, 11], [20]]);
  });

  test("keeps the order of the items, in the sets and between them", () => {
    expect(joinAllAlike([5, 20, 6, 21, 4], closeNumbers)).toEqual([[5, 6], [20, 21], [4]]);
  });

  test("gives no sets for no items", () => {
    expect(joinAllAlike([], closeNumbers)).toEqual([]);
  });
});
