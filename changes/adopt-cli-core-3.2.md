### Fixed

- **AI agents get shorter answers from b24 over MCP.** `b24_tools_search` returns at most 5 matches, with full
  arguments for the first 2 only; an exact name with `schema: true` gives a command's whole schema. Records an agent
  reads leave out empty fields. The terminal, `--json` and `--full` answers stay the same. Built on
  @wirecat/cli-core 3.2.0.
- **An agent that asks to find a contact gets `people list` first.** Its short help now reads "find contacts in the
  CRM by name or field".
