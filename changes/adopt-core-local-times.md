### Fixed

- **Times show in your own time zone, with the offset.** Text lines print `2026-11-01 08:00 +01:00`, not a UTC time
  with no mark, and `--compact` rows give the whole date with its year. A `--json` answer keeps every UTC field and
  adds `<field>_local` beside it, such as `created_at_local`, with the zone in `meta.timezone`. Built on
  @wirecat/cli-core 3.9.0 and @wirecat/cli-base 3.2.1 (were 3.8.13 and 3.1.4).
- **`b24 commands` prints an index of the command groups** once the full list is too long for one screen;
  `b24 commands <group>` lists that group's commands by section.
- **The first `--help` screen is shorter.** "For agents: `b24 skill show`" sits right under the usage, and the list of
  other WireCat tools is one `wcat search all` line and `wcat --help`.
