### Fixed

- **`activities create comment` writes on a deal or lead the local copy does not keep.** Name it by the portal's id:
  `--subject lead:crm:25` or `deal:crm:12`. A `mine` sync keeps only the profile's users' records, so a comment on a
  colleague's lead used to fail with "the deal lead:… is not in the local store", and the only way out was a raw
  `api call`. b24 reads the record on the portal first, so a wrong id writes nothing. `lead:<n>` is still the copy's
  reference, as `leads list` prints it: the copy's numbers are not the portal's ids. On cli-core 3.17.1 and
  cli-base 3.3.1.
