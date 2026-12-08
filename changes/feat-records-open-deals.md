### Fixed

- **`records lookup` brings the deals of every contact it found**, open or closed, so the open-deal level can win: the
  duplicate search by phone never returns a deal. One more list per call when a contact was found, newest first, filtered on `contactsId`, which also matches
  a deal where the contact is not the main one.
