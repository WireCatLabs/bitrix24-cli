### Fixed

- **Every `sync` indexes the copied activities for search by meaning, until its time limit.** `--embed` is no longer
  needed and stays accepted. Without the meaning model the sync still saves what it read and answers complete, and
  names `b24 <profile> models download <model>` in `missing` and `next`. Built on @wirecat/cli-core 3.15.5 (was
  3.14.4).
