### Fixed

- **`records lookup` says when each lead, deal and contact last changed** (`updated_at`), so a recording rule passes
  over an open deal nobody touched for three months and puts the note on a fresh lead or the contact instead. Built
  on @wirecat/cli-core 3.19.1 (was 3.19.0).
- **The upgrade check gives each step 60 s, not 5 s** (@wirecat/cli-testing 0.8.0, was 0.7.0). Under machine load
  the step that seeds the previous version's store took over 5 s and failed releases although b24 was fine.
