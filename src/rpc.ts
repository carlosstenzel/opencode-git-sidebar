import { Rpc } from "@opencode/plugin/rpc"

const directoryInput = {
  type: "object",
  properties: {
    directory: { type: "string" },
  },
  required: ["directory"],
  additionalProperties: false,
} as const

const statusOutput = {
  type: "object",
  properties: {
    repo: { type: "string" },
    branch: { type: "string" },
    dirty: { type: "boolean" },
    changes: { type: "number" },
    ahead: { type: "number" },
    behind: { type: "number" },
    upstream: { type: "string" },
  },
  required: ["repo", "branch", "dirty", "changes", "ahead", "behind", "upstream"],
  additionalProperties: false,
} as const

const branchOutput = {
  type: "object",
  properties: {
    name: { type: "string" },
    current: { type: "boolean" },
    upstream: { type: "string" },
    ahead: { type: "number" },
    behind: { type: "number" },
    hash: { type: "string" },
    subject: { type: "string" },
    date: { type: "string" },
  },
  required: ["name", "current", "upstream", "ahead", "behind", "hash", "subject", "date"],
  additionalProperties: false,
} as const

const commitOutput = {
  type: "object",
  properties: {
    hash: { type: "string" },
    short: { type: "string" },
    subject: { type: "string" },
    author: { type: "string" },
    date: { type: "string" },
    files: { type: "array", items: { type: "string" } },
    parents: { type: "array", items: { type: "string" } },
    refs: { type: "array", items: { type: "string" } },
  },
  required: ["hash", "short", "subject", "author", "date", "files", "parents", "refs"],
  additionalProperties: false,
} as const

const changeOutput = {
  type: "object",
  properties: {
    status: { type: "string" },
    path: { type: "string" },
    // Optional extras for the Files tab; older GUIs ignore them.
    from: { type: "string" },
    additions: { type: "number" },
    deletions: { type: "number" },
    binary: { type: "boolean" },
  },
  required: ["status", "path"],
  additionalProperties: false,
} as const

const pullOutput = {
  type: "object",
  properties: {
    number: { type: "number" },
    title: { type: "string" },
    url: { type: "string" },
    branch: { type: "string" },
    checks: { type: "string", enum: ["success", "failure", "none"] },
  },
  required: ["number", "title", "url", "branch", "checks"],
  additionalProperties: false,
} as const

const issueOutput = {
  type: "object",
  properties: {
    number: { type: "number" },
    title: { type: "string" },
    url: { type: "string" },
    author: { type: "string" },
    labels: { type: "array", items: { type: "string" } },
    comments: { type: "number" },
    date: { type: "string" },
  },
  required: ["number", "title", "url", "author", "labels", "comments", "date"],
  additionalProperties: false,
} as const

const resultOutput = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    text: { type: "string" },
  },
  required: ["ok", "text"],
  additionalProperties: false,
} as const

const diffInput = {
  type: "object",
  properties: {
    directory: { type: "string" },
    path: { type: "string" },
    // Original path of a rename, so the diff shows the rename instead of a whole new file.
    from: { type: "string" },
  },
  required: ["directory", "path"],
  additionalProperties: false,
} as const

const diffOutput = {
  type: "object",
  properties: {
    text: { type: "string" },
    // True when an untracked directory has more files than the diff shows.
    truncated: { type: "boolean" },
  },
  required: ["text"],
  additionalProperties: false,
} as const

const commitSelectedInput = {
  type: "object",
  properties: {
    directory: { type: "string" },
    message: { type: "string" },
    files: { type: "array", items: { type: "string" } },
  },
  required: ["directory", "message", "files"],
  additionalProperties: false,
} as const

export const Git = Rpc.define({
  id: "git-sidebar",
  methods: {
    status: {
      input: directoryInput,
      output: statusOutput,
    },
    pulls: {
      input: directoryInput,
      output: {
        type: "array",
        items: pullOutput,
      },
    },
    issues: {
      input: directoryInput,
      output: {
        type: "array",
        items: issueOutput,
      },
    },
    branches: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          limit: { type: "number" },
        },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "array",
        items: branchOutput,
      },
    },
    commits: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          limit: { type: "number" },
          all: { type: "boolean" },
        },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "array",
        items: commitOutput,
      },
    },
    changes: {
      input: directoryInput,
      output: {
        type: "array",
        items: changeOutput,
      },
    },
    branchAction: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          action: { type: "string", enum: ["checkout", "create", "delete", "merge"] },
          name: { type: "string" },
        },
        required: ["directory", "action", "name"],
        additionalProperties: false,
      },
      output: resultOutput,
    },
    pull: {
      input: directoryInput,
      output: resultOutput,
    },
    push: {
      input: directoryInput,
      output: resultOutput,
    },
    commit: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          message: { type: "string" },
        },
        required: ["directory", "message"],
        additionalProperties: false,
      },
      output: resultOutput,
    },
    commitSelected: {
      input: commitSelectedInput,
      output: resultOutput,
    },
    fileDiff: {
      input: diffInput,
      output: diffOutput,
    },
    pr: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          title: { type: "string" },
        },
        required: ["directory"],
        additionalProperties: false,
      },
      output: resultOutput,
    },
  },
  events: {},
})
