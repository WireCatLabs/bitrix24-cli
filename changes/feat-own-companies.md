### Fixed

- **Your own mark of a company wins over the portal's.** Built on @wirecat/cli-core 3.8.13 (was 3.6.0): a company you
  mark as yours keeps `own_by: owner` at every sync, a company you say is not yours stays out though the portal lists
  it as its own, and a company you mark outside the portal gets the portal's users as employees (withdrawn when you
  unmark it) and its customers once you map the company type.
