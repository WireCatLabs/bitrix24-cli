### Added

- **A recording rule's CRM note goes on the record the portal bound the call to.** `meetings sync` keeps it as the
  call's `crmRecord` (cli-core 3.17.5): the lead, deal or contact of `CRM_ENTITY_TYPE`, else the owner of the call's
  CRM activity (`crm.activity.get`, one request for each such call a sync reads, its 3-hour overlap included; a
  portal that refuses it leaves the call unbound). The call's time zone is the portal's, from the offset of
  `CALL_START_DATE`, so the note's first line reads `14:05 МСК`.
- **`records by-phone --phone-file -`**: the leads, contacts and companies the portal holds under one number, with
  each lead's status (open, junk or converted) and when each was made, and no names or phones. One
  `crm.duplicate.findbycomm` and one list per kind. A recording rule asks it for a call the portal bound to nothing.
