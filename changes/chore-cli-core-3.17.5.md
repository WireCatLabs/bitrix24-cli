### Added

- **Search by meaning embeds on the GPU, 3-5x faster where a GPU answers.** `embeddinggemma-gpu` is the default text
  model now. The first use downloads it (334 MB) and llama.cpp (46-89 MB). The store moves to it one part per sync,
  and search reads the earlier vectors until the move is done. A model chosen with `models set` never moves.

### Fixed

- **b24 and wcat no longer embed one shared store again and again.** wcat moves a shared store to the new default
  model and drops the old vectors. b24 on the older core embedded them again, in a loop with wcat. Built on
  @wirecat/cli-core 3.17.6 (was 3.17.1).
