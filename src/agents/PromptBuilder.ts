import type { ContextFile } from "../domain/EntrypointContext";

/**
 * Builds a user prompt out of named sections.
 *
 * Data that travels between agents (entrypoints, findings) is always written as JSON.
 * Source code is written as plain text with line numbers, because models read code
 * much better that way than as an escaped JSON string.
 */
export class PromptBuilder {
  private readonly sections: string[] = [];

  json(tag: string, value: unknown): this {
    this.sections.push(`<${tag}>\n${JSON.stringify(value, null, 2)}\n</${tag}>`);
    return this;
  }

  code(files: ContextFile[]): this {
    const rendered = files.map(({ file, depth }) => {
      const numbered = file.lines.map((line, index) => `${index + 1}| ${line}`).join("\n");
      const note = depth === 0 ? ' note="the entrypoint is in this file"' : "";
      return `<file path="${file.path}" language="${file.language}"${note}>\n${numbered}\n</file>`;
    });
    this.sections.push(`<code>\n${rendered.join("\n\n")}\n</code>`);
    return this;
  }

  text(tag: string, content: string): this {
    this.sections.push(`<${tag}>\n${content}\n</${tag}>`);
    return this;
  }

  build(): string {
    return this.sections.join("\n\n");
  }
}
