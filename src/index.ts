import { Plugin } from "@opencode/plugin"

// Git sidebar contributions live in the GUI window half (`gui/`).
// This entry only lets the plugin load cleanly on the server side.
export default Plugin.define({
  id: "git-sidebar",
  setup() {},
})
