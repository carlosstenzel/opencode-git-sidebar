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
    branch: { type: "string" },
    dirty: { type: "boolean" },
    changes: { type: "number" },
    ahead: { type: "number" },
    behind: { type: "number" },
    upstream: { type: "string" },
  },
  required: ["branch", "dirty", "changes", "ahead", "behind", "upstream"],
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

const resultOutput = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    text: { type: "string" },
  },
  required: ["ok", "text"],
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
    push: {
      input: directoryInput,
      output: resultOutput,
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
