### Fixed

- **`meetings sync --meeting <CALL_ID>` copies that one call.** It failed with "Bitrix24 telephony cannot be asked
  for meetings here; use --backend archive or both", and `meetings sync` has no `--backend`. Now the call is read by
  its id, whoever on the portal took it, and stored with the employee, the client and, with `download_recordings` on,
  its recording. A plain `meetings sync` still copies only the calls of the users the CRM sync chose.
  `meetings show <CALL_ID>` now reads a call the copy does not hold from the portal, and stores nothing; its
  `--json` answer names `meetings sync --meeting` as the next step at the top level, beside `item`. Built on
  @wirecat/cli-core 3.12.6 (was 3.12.0).
