# Working outside the project folder

The agents' file tools (`read`, `write`, `edit`, `list`, `glob`, `grep`), `view_image` and the shell's `workdir` start in
the open project folder (the workspace), and they are no longer locked to it (from 0.0.18a). When the user's request
needs something elsewhere on the computer (a folder they name, an MCP server they downloaded, a config file in their
home folder) an agent gives the absolute path (`~` is the home folder) and works there.

Before, a path outside the workspace was answered with "Path is outside the workspace." and the shell refused a
`workdir` outside it; models took that as the end of the road (an MCP server on the disk could not be read, built or
connected). A shell command itself was never confined (an absolute path in the command always worked), so the old limit
only made agents give up where a command would have worked.

| Access | What happens at a path outside the workspace |
|---|---|
| Turbo | It works. |
| Ask | The user is asked first, like for a shell command: "Outside the workspace", with what is wanted (`read C:\...`, `write C:\...`, `list C:\...`). |

- One yes covers that file, or the whole folder for `list`, `glob` and `grep`, until the turn ends. A yes to reading is
  not a yes to writing. A new turn, or a change of the access mode, forgets every yes (`forgetGrants` in
  `app/harness/fs-tools.cjs` and `image-tools.cjs`, called by `setRoot` and `setAccess` in `app/harness/index.cjs`).
- A refusal comes back to the agent as "The user did not allow access to ..., which is outside the workspace".
- A path inside the workspace never asks. Managers' file ownership, the shared files of the blueprint and the "read
  before you overwrite" rule work as before; `web_fetch` with `save_as` still only writes into the workspace.
- Every agent is told when to go outside (`WORK` in `app/harness/prompts.cjs`): when the user's request needs it, never
  to look around. The tool descriptions say the same.
- `shell` takes `workdir` outside the workspace too; in Ask access the dialog shows the command with its folder.

## Connecting an MCP server that is on this computer

`connect_mcp` used to take a GitHub URL or an npm package. It now also takes the program of a server that already
lives on the disk:

```
connect_mcp { command: "node", args: ["C:\\tools\\my-mcp\\build\\index.js"], env: { API_KEY: "..." }, cwd: "C:\\tools\\my-mcp", title: "My MCP" }
```

The agent reads the server's folder and README with the file tools, installs what it needs with the shell
(`workdir` in that folder), then connects it. The approval dialog says exactly what runs ("MCP server: runs node ...
index.js"), in which folder, and which environment variables it is given (names only, never values). The record is kept
like every other plugin record (`userData/plugins`), so it starts again with Zenith; the variables are stored in it as
plain text, like the rest of the plugin store. `cwd` must be an existing folder; without it the server runs in its own
folder under Zenith's data, never in the user's project. A server that is already connected is not connected twice.

## Tests

- `test/harness.test.cjs` section J2: Turbo reads, lists, globs, greps, writes and edits outside the workspace, `~`, the
  shell in another folder, Ask access refusing, one yes covering the folder, a read yes not covering a write, the next
  turn asking again, `connect_mcp` forwarding command/args/env/cwd, and the instruction text. `view_image` outside the
  workspace is checked in section W.
- `test/plugin-store.test.cjs`: a local server connects by command with its folder and keys, the approval text names
  what runs and hides the values, it survives a restart, and a missing folder, a multi-line command or a bad variable
  name is refused.
