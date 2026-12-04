### Fixed

- **A release that only adds something is a patch, as in every WireCat CLI.** `pnpm version:check` now runs the shared
  `cli-dev changelog level`, where `Added` keeps the patch and only `Changed — may break callers` or `Removed` raises
  the minor. b24's own check asked a minor for any `Added`. Built on @wirecat/cli-core 3.12.12 (was 3.12.10).
