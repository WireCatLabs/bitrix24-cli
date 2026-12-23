### Fixed

- `session start` refuses a portal user another profile is signed in as through a local application, as it already did for a webhook; before, two profiles could each keep a copy of one CRM.
- `setup apply` with a webhook that cannot be saved keeps the profile's application sign-in; before, it was removed first.
- An error about a refused or oversized download, a recording that is missing or is not audio, a bad request body or a bad id keeps its own reason; before, it carried only the general reason of its code.
