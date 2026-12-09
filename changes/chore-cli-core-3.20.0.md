### Changed — may break callers

- **`mcp add` installs a profile whose tools may write without `--allow-writes`.** It says on stderr how many tools
  may write and how to turn writes off (`b24 config set writes off`). `--allow-writes` is still accepted and does
  nothing. A script that counted on the refusal checks `potential_writes` in the answer instead.

### Fixed

- **`meetings transcribe` counts as sending audio elsewhere only when `wcat models speech` chose a service.** With the
  local model it is a plain fetch: over MCP it waits behind syncs, and `mcp serve` relays it to a running server. With
  `wcat models speech set openai` it runs beside other calls to a model service, and is never relayed.
- **A `readonly` profile refuses `account remove --delete-data`**, which deletes the portal's data from this
  computer. `--keep-data` runs as before.
- Built on @wirecat/cli-core 3.20.0 (was 3.19.0).
