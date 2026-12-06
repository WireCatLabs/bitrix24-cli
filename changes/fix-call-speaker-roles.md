### Fixed

- **A call transcript names the employee and the client by channel, not by who spoke first.** The employee is on the
  first channel of a stereo recording and the client on the second, on incoming and outgoing calls. Before, whoever
  spoke first was taken as the one who answered. On outgoing calls that swapped the names when the employee spoke
  first or the callee's voice menu did, and a recording that started mid-call or with a voice menu kept "Channel 1"
  and "Channel 2". Measured on 24 calls of one portal: 6 had wrong or no names, now all 24 match. Transcripts made
  before keep their names until `meetings transcribe --replace`.
