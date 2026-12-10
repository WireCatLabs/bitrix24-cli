### Fixed

- **The webhook's own user is you.** A sync now links that user to you in WireCat even when their e-mail address
  sits on a mail contact no account has seen, so the clients of your own deals and leads count as your contacts
  (cli-core 3.20.11). `config set crm.bitrix24:<portal>.owner-link off` still turns it off.
- **cli-core 3.20.11** (from 3.20.10): the authors, assignees and commenters of Linear and GitHub issues and pull
  requests become people, and the shared store moves to version 93, so every other WireCat CLI that opens it needs
  a version that speaks it (`<cli> upgrade`).
