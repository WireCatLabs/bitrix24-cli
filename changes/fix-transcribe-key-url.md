### Fixed

- **A call that fails to transcribe says what to do.** `meetings transcribe` runs on cli-core's shared transcription
  engine, as Beeline, Asterisk and Zoom do: each failed call carries `engine` (the local speech model that heard it)
  and `fix` (the exact command that fixes the cause or runs the call again, or `null`), in the same wording. A speech
  model gone from this computer stops the run there with `stopped: true`, instead of failing every call after it.
- **Transcription follows WireCat's shared speech setting.** It stays on this computer unless the owner chooses a
  service for every WireCat tool with `wcat models speech set openai …`; then the calls' audio goes there, and the run
  says so on stderr before the first call is sent. A failure names the shared setting and its fix,
  `wcat models speech set local`.
