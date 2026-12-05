### Fixed

- **`meetings transcribe --replace` stores the new speaker names on a call transcribed before.** When the new run gave
  the same transcript as an earlier, already replaced one (for example "Channel 1" and "Channel 2" on a recording
  that starts mid-conversation), the store counted it as a repeat. The run reported success, and the call kept the
  swapped manager and client roles. The new run now becomes the live transcript. Built on @wirecat/cli-core 3.14.3 (was 3.14.2).
