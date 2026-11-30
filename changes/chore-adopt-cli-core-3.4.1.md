### Added

- **`b24 <profile> meetings sync --query <query>` and `meetings sync --meeting <id>`** keep what `meetings list
  <query>` and `meetings show <id>` read from Bitrix24, the way those commands kept it before. Neither moves the
  position a plain `meetings sync` reads on from. Built on @wirecat/cli-core 3.4.1 (was 3.2.0).

### Changed — may break callers

- **`meetings list` and `meetings show` no longer write to the store.** A call the store lacks is shown from
  Bitrix24's answer with `found_in: server`, and its `ref` and `id` are `null`. The answer names the `meetings sync`
  that keeps it.

### Security

- **Search by meaning no longer lets ONNX Runtime report to Microsoft** (cli-core 3.4.1, was 3.2.0). Microsoft's ONNX
  Runtime runs the meaning models once `b24 models download` placed it. Its usage telemetry is on by default: on Linux
  and macOS it kept a device id and an event queue in `~/.cache/Microsoft/DeveloperTools/.onnxruntime/` (macOS:
  `~/Library/Application Support/Microsoft/DeveloperTools/.onnxruntime/`) and sent usage events to Microsoft. b24
  now turns it off before the runtime loads. A folder written before this release stays until you delete it. Measured
  before and after in
  [cli-testing](https://github.com/WireCatLabs/cli-testing/blob/main/performance/search/onnx-telemetry/README.md).
