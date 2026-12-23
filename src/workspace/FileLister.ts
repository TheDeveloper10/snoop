import { readdirSync } from "node:fs";

/** Lists the files of one target directory, as paths relative to it with forward slashes. */
export class FileLister {
  /**
   * Git knows best which files belong to a project (it honours .gitignore),
   * so it is asked first. Folders that are not git repositories are walked.
   */
  list(directory: string): string[] {
    return this.listWithGit(directory) ?? this.listByWalking(directory);
  }

  private listWithGit(directory: string): string[] | null {
    try {
      const git = Bun.spawnSync(
        ["git", "-C", directory, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        { stdout: "pipe", stderr: "ignore" },
      );
      if (git.exitCode !== 0) return null;
      return git.stdout.toString().split("\u0000").filter(Boolean);
    } catch {
      return null; // git is not installed
    }
  }

  private listByWalking(directory: string): string[] {
    const entries = readdirSync(directory, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/"))
      .map((absolutePath) => absolutePath.slice(directory.length + 1));
  }
}
