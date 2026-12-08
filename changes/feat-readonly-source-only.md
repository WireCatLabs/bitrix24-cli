### Changed — may break callers

- **`readonly` now stops only a change on the portal** (cli-core 3.18.0). `files download`, `meetings export`,
  `meetings repair`, a sync, tags and a transcription run under `readonly`, in a terminal and over MCP through
  `b24_read` alike; before, `readonly` refused the first three both ways. Moves, updates, deletes and other changes on
  the portal stay refused. `b24_write` refuses a command that changes only this computer and names `b24_read`. The
  MCP, permissions and skill pages say so.

### Fixed

- **`meetings repair --yes` keeps working under cli-core 3.18.** The meetings commands opened the store read-only for
  every command the MCP read tool runs, which now includes local writes; the store opens read-only only for a read
  and for `meetings export --output`.
- **`sync` holds its calls step to the MCP server's `--permission` levels.** `mcp serve --permission meetings=deny`
  stopped a direct `meetings sync` but not the calls that `sync` copies after the CRM; that step also gets the call's
  cancel signal now.
