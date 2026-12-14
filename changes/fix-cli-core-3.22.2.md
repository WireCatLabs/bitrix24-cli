### Added

- **`store compact` gives the store's free pages back to the disk and puts its pages in order** (cli-core 3.22.2).
  `--dry-run` says what it would free, and a running `serve` compacts the store at night at most once a week. `store
  info` shows the last compact.

### Fixed

- **A schedule's timer keeps working after a Node or package upgrade** (cli-core 3.22.2). The systemd units that
  `schedule` and `serve` write now start a stable program link instead of a versioned Node folder, and units made by
  an earlier version are repointed.
- **`session status --check --offline` refuses before it opens the keyring** (cli-core 3.22.1).
