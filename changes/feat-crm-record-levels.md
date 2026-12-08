### Fixed

- **`records lookup` says `open` or `closed` for a lead or deal**, not `junk` for every lost lead: a lead lost as
  «Не дожал» is closed, not junk. A converted lead also brings the deal and contact it became, which need not hold the
  number. `--target <ref>` adds the record a call is bound to, with its status, when the number does not find it. The
  new cli-core chooses a recording's record by level among them: open deal, open lead, contact, closed deal, closed
  lead.
