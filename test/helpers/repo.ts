import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)

// Isolates the temporary repository from the developer's global/system Git config.
export const testGitEnv: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  LC_ALL: "C",
}

export type TestRepo = {
  directory: string
  git: (...args: string[]) => Promise<string>
  write: (path: string, content: string) => Promise<void>
  read: (path: string) => Promise<string>
  cleanup: () => Promise<void>
}

export async function createRepo(options: { bare?: boolean } = {}): Promise<TestRepo> {
  const directory = await mkdtemp(join(tmpdir(), "git-sidebar-repo-"))
  const git = async (...args: string[]) => {
    const { stdout } = await exec("git", args, { cwd: directory, env: testGitEnv })
    return stdout.trim()
  }
  await git("init", ...(options.bare ? ["--bare"] : []), "-q")
  await git("config", "user.name", "Git Sidebar Tests")
  await git("config", "user.email", "git-sidebar-tests@example.com")
  return {
    directory,
    git,
    write: async (path, content) => {
      const file = join(directory, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, content)
    },
    read: (path) => readFile(join(directory, path), "utf8"),
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}
