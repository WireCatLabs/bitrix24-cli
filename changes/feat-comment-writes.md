### Added

- `activities create comment` adds a timeline comment to a deal, a lead, a contact or a company
  (`crm.timeline.comment.add`). With `--subject` given more than once, the comment is made on the deal or lead and
  bound to the other records (`crm.timeline.bindings.bind`), so one comment shows on each. It is read back under the
  id a sync gives it, so the copy holds it once. `cli-core`'s CRM writer and `wcat` now see that `b24` writes
  comments.

### Fixed

- `api call crm.timeline.comment.add`, `crm.timeline.comment.update` and `crm.timeline.bindings.bind` also check
  `activities.create`, so denying it stops a comment on every path.
