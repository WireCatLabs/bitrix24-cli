### Fixed

- **b24 reads and writes the store the other WireCat tools now use.** cli-core 3.12.0 moves the store to version 89
  (notifications), and a CLI on an older cli-core cannot read a store a newer one has migrated. A sync started from
  WireCat Desktop prints progress lines that Desktop shows. `search all` also matches the values of a deal's or a
  lead's fields. The first `sync` after the upgrade joins CRM contacts that share one full name; `people unmerge`
  takes a join back. Built on @wirecat/cli-core 3.12.0 and @wirecat/cli-base 3.2.5 (were 3.9.0 and 3.2.4).
