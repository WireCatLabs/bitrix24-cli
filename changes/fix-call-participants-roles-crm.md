### Fixed

- **A call copied again after `phone_region` was set keeps one client.** Before, `meetings sync --rescan` or
  `--meeting` added the client under the `+7…` number beside the one stored as written, so the call had the client
  twice and a recording rule's prompt named them twice. The old row now moves to the new number (cli-core
  `SourceParticipant.replaces`). Built on @wirecat/cli-core 3.14.2 (was 3.13.0), which also makes `b24 mcp add`
  name Node by its stable link `~/.local/share/wirecat/node`.
- **A recording that starts mid-conversation keeps "Channel 1" and "Channel 2".** Whoever speaks first is taken as
  the one who answered only when the other side speaks within 10 seconds; a longer gap means the first voice was
  already mid-sentence, and the roles came out swapped.
