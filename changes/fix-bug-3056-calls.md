### Fixed

- Two `calls export` runs at once no longer register one call twice: one export runs at a time for a portal, and a second is refused.
- `calls export` exits with an error code when a call could not be written, and names the calls written before a refusal, a cancel or a lost answer stopped it.
- A recording whose download is cut off no longer stops the sync of the calls: the call is saved without it.
- `sync` says why the calls were not copied instead of only "meetings sync failed".
- `meetings sync` says when it is not complete: with a call that could not be saved whole, the answer has `failed`, `complete: false` and `issues`. The exit code stays 0, and the next sync tries that call again.
