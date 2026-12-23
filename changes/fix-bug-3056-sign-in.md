### Fixed

- `session start` refuses a portal user another profile is signed in as through a local application, as it already did for a webhook; before, two profiles could each keep a copy of one CRM.
- `setup apply` with a webhook that cannot be saved keeps the profile's application sign-in; before, it was removed first.
- A request body `api call` cannot take and an id that is not a number are refused with their own reasons, `body.invalid` and `id.invalid`; before, the error carried only the general reason of its code.
