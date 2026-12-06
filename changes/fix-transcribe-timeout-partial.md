### Fixed

- **`meetings transcribe` keeps its answer when it runs into its time limit.** A run over several calls that reached
  its 15 minutes answered only `timeout` and exit 9, though the calls it had finished were saved. Now it starts no call
  that would not end before the limit, and cuts a call that runs too long while there is still time to answer. The
  answer has `stopped: true` and `meta.complete: false`, and its next step names the calls it finished and runs the
  ones it did not reach: the same words again, or the missing calls by id after `--replace`.
