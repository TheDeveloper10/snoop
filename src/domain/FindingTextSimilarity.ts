import type { Finding } from "./Finding";

/** Words that appear in almost every text and say nothing about the flaw. */
const COMMON_WORDS = new Set(
  (
    "a an the in on of to and or for is are via with without by from at as be not no its it that this does do can " +
    "any all which when then so into only also but if has have than because every each one may will"
  ).split(" "),
);

/**
 * Says how alike the texts of two findings are: 0 when they share no word, 1 when they use the same words.
 *
 * Two agents describe one flaw in different sentences, but with the same words: the function,
 * the parameter, the kind of mistake. So the words of title and description are counted and the
 * counts are compared (cosine similarity). The order of the words does not matter.
 *
 * No model is involved: the same two texts always give the same number.
 */
export class FindingTextSimilarity {
  between(first: Finding, second: Finding): number {
    const firstWords = this.wordCounts(first);
    const secondWords = this.wordCounts(second);

    let shared = 0;
    for (const [word, count] of firstWords) shared += count * (secondWords.get(word) ?? 0);
    const lengths = this.length(firstWords) * this.length(secondWords);
    return lengths === 0 ? 0 : shared / lengths;
  }

  /** How often each word is used in the title and the description. */
  private wordCounts({ title, description }: Finding): Map<string, number> {
    const counts = new Map<string, number>();
    for (const word of `${title} ${description}`.toLowerCase().split(/[^a-z0-9_]+/)) {
      if (word.length < 3 || COMMON_WORDS.has(word)) continue;
      // "checks", "checked" and "checking" are one word. The rule is crude on purpose ("pass" and "passes"
      // stay two words): a fuller rule was measured on the same pairs as the thresholds and told
      // one flaw from two flaws less well, because it also makes different texts more alike.
      const stem = word.replace(/(ing|ed|es|s)$/, "");
      counts.set(stem, (counts.get(stem) ?? 0) + 1);
    }
    return counts;
  }

  private length(counts: Map<string, number>): number {
    let squares = 0;
    for (const count of counts.values()) squares += count * count;
    return Math.sqrt(squares);
  }
}
