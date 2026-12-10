### Fixed

- **The clients of your own deals and leads are your contacts, not strangers.** `sync` links the webhook's or the
  local application's user to you in WireCat (cli-core 3.20.10). A user already joined to someone under another name
  is only proposed. When the webhook belongs to a colleague or a service account,
  `config set crm.bitrix24:<portal>.owner-link off` turns it off
  (docs/usage.md, "Whose deals and leads").
- **cli-core 3.20.10** (from 3.20.0): contacts never list the owner as a contact of their own, and the shared store
  moves to version 92, so every other WireCat CLI that opens it needs a version that speaks it (`<cli> upgrade`).
