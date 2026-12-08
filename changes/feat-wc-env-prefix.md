### Changed — may break callers

- **Rename `B24_*` to `WCB24_*`.** From this release b24 reads only the `WCB24_` names (`WCB24_PROFILE`,
  `WCB24_TOKEN`, `WCB24_CONFIG_DIR`, `WCB24_STATE_DIR`, `WCB24_CACHE_DIR`, `WCB24_READ_ONLY`,
  `WCB24_NO_UPDATE_CHECK`, `WCB24_BITRIX24_CLIENT_ID`, `WCB24_BITRIX24_CLIENT_SECRET`); the old `B24_*` names do
  nothing. Rename them in your shell profile, scripts, cron jobs and systemd units. Schedules saved before keep
  running. Restart a running `mcp serve`. Built on @wirecat/cli-core 3.19.0 (was 3.18.1) and @wirecat/cli-base 3.4.0
  (was 3.3.1).
