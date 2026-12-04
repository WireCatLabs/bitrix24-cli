### Added

- **`meetings list --backend server` searches the portal's calls by employee, date and length**, with the shared
  query language: `b24 work meetings list --backend server 'manager:10365 started_at>=2026-11-20 duration_ms>20000'`.
  It reads the calls the webhook's user may see on the portal, any employee's, newest first, stores nothing, and each row's `provider_id` is the `CALL_ID` that
  `meetings sync --meeting` copies. It needs no `api` permission. A plain `meetings list` now shows the portal's
  newest calls too, as `found_in: server`; `--backend archive` reads the store only (cli-core 3.13.0, cli-base 3.2.8).
- **A sync that finds none of the signed-in user's calls names this search** next to `--meeting`.

### Fixed

- **A call's title and description no longer hold the client's number**: "Incoming call", "Outgoing call". Both go
  to a model with every prompt; the number stays in `call.client_phone`. Calls stored before keep the old title until
  `meetings sync --rescan`.
- **The employee on a call has their name**, read once per run from the portal, so `meetings show` and transcripts
  name them. A call `meetings sync --query` copies still has none; `--meeting` gives it.
- **A stereo recording's channels are named Manager and Client, per call**, as a guess: whoever speaks first answered
  the phone, the employee on an incoming call and the client on an outgoing one. Before, they were "Channel 1" and "Channel 2",
  and the client was sometimes on the first channel.
