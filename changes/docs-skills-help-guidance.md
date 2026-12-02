### Fixed

- **The agent skill is a 6 KB core that sends searches to `wcat` first.** `SKILL.md` keeps what b24 does, the profile
  rule, the usual read in six steps, the write boundaries and the mistakes agents made in tests; the detail stays in
  `references/`. It says `wcat search all` searches the CRM together with mail, chats and notes, and that `b24`'s own
  `search all` is the one that finds deals by what their comments and calls mean. `pnpm check:agent-docs` now
  allows 6,144 bytes for `SKILL.md` and 12,288 for each reference.
