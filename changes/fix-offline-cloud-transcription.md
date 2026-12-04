### Added

- **`activities create --text-file <path>` reads a comment's text from a file, or stdin with `-`**, so WireCat
  recording rules hand a comment over without the command line, where other programs see it (cli-core 3.12.10).

### Fixed

- **`meetings transcribe --offline` refuses the service WireCat's shared speech setting chose**, before any call is
  downloaded or sent (`offline.refused`), and names `wcat models speech set local` to transcribe on this computer
  instead. Before, `--offline` still sent the speech to the service.
- **`meetings transcribe --offline` downloads no recording from the portal**: it transcribes the calls whose recordings
  `download_recordings` kept and lists the others as failed (`offline.refused`).
