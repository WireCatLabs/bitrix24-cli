# b24 — design

Written by `npx @wirecat/cli-template new`. The agent reads it first, asks the further questions the reference CLI
does not answer, and starts building only after the owner has read it.

## Answers

- **Category:** CRM (sales: deals, contacts, companies)
- **Content languages:** ru, en
- **Sign-in:** an API token or key
- **The API:** official API documentation only
- **How people filter:** by time, by person, by container (chat, folder, calendar), by words in the text, by status or label
- **Never in the store, a log or the output:** tokens and passwords, links that carry a secret
- **Untrusted input:** messages from other people, names and titles set by others, links

## Reference CLI

No CRM CLI exists yet, so `b24` learns from three, each for one part:

- [gcal-cli](https://github.com/WireCatLabs/gcal-cli): a provider API over HTTP, the `api list | show | call` group,
  per-method permission keys, the write guard and `session list`.
- [beeline-cli](https://github.com/WireCatLabs/beeline-cli): sign-in with a token read hidden or from stdin, kept in
  the keyring.
- [tg-cli](https://github.com/WireCatLabs/tg-cli) `src/bot/transport.ts`: a secret inside the URL path, kept out of
  every error, log and run record.

## Content languages

Languages: ru, en.

## Further answers

Answered from the owner's plan for `b24` (2026-11-06) and his rulings on it.

### Words

- The command is `b24`; the keyring service and the config folder are `bitrix24-cli` (WC-SECR-4).
- CRM records keep cli-base's words: `deals`, `leads`, `pipelines`, `stages`, `products` and `users`. A Bitrix
  contact is a `people` record and a Bitrix company an `organizations` record, the words every WireCat CLI already
  uses.
- A deal's or lead's stage changes with `move`. Won and lost come from the stage's own outcome (`open`, `won`,
  `lost`), which Bitrix24 keeps in the stage's semantics, never from its name.

### The store and the portal

- Deals, leads, pipelines and stages are read from cli-core's store after `sync`, with `--offline` too. People,
  organizations, products and users ask the portal on every read, and refuse `--offline`. `fields` reads the
  definitions the last sync stored.
- A list follows WC-OUT-5. Bitrix24's newer API (REST 3.0) gives no total, so `page.total` is left out and
  `page.has_more` says whether another page exists. `products list --all` has no cap: a long walk is cut by the run's
  budget and answers `meta.complete: false` (WC-CMD-10). `people`, `organizations` and `users` are cli-core's shared
  live lists (`CrmSource.list`, `get`), paged by `--limit` and `--page` only.

### Storing, indexing, syncing and deleting

1. **Kept locally.** Pipelines, stages, deals and leads as CRM records in cli-core, read by cli-core's shared
   `deals`, `leads`, `pipelines` and `stages` commands (`addCrmCommands`);
   contacts as `people` identities, joined to a person only by an exact email (WC-ACCT-11); companies as
   organizations through the records mapping, each its own organization: cli-core never matches one by name, not
   even as a candidate (WC-DATA-1, WC-DATA-2; cli-core `src/store/sqlite/crm.ts` `saveOrganizations`). Custom fields of deals, leads and companies go into the record's metadata with their labels; cli-core's
   answer does not show them yet. A lead stands in one pipeline b24 makes, `Leads` (`0`), since Bitrix24's leads
   have none.
2. **How it syncs.** On demand, with cli-core's `sync` over b24's `CrmSource` (`src/crm/source.ts`): REST 3.0 lists
   by id (keyset paging, so a record changed mid-round shifts nothing), changes from `updatedTime` at the last
   round's start less ten minutes, then cli-core's daily id-only pass that finds deletions. Bitrix24 sends events only to an installed app, and a webhook cannot install one, so
   there is no change token to follow. `store status` shows where the sync stands.
3. **Whose deals and leads.** A sync copies the deals and leads of the users the owner chose in
   `crm.bitrix24:<portal>.unassigned` (cli-core's `also`), never the whole CRM, an administrator's sync included. With
   none chosen it copies the signed-in user's own: the owner's ruling (2026-11-12) «выбирать id не надо, это всегда
   текущий человек», which replaces the refusal `bitrix.scope-users-unchosen` of 0.12.0. A chosen list is for the
   owner's development on another portal, where the webhook is a colleague's (NEED-2502), and leaves the signed-in
   user out unless named. cli-core keeps the webhook's user in every `mine` scope; b24 leaves their rows out of its
   lists when a list is chosen without them, and a deal handed to them in a round of changes leaves at the next id pass. The owner's ruling (2026-11-10): «не надо выгружать все
   вообще, в этом нет смысла, я бы в битриксе скорее искал своих клиентов». A sync under a stored `scope all` is refused
   (`configuration_error`, reason `bitrix.scope-all-refused`, was `bitrix.scope-all-admin-only`) and says to set
   `mine`; another client is found by a live read, `people list` or `organizations list`. Under `mine` contacts and
   companies are only those assigned to the same users, or named (`contactId`, `contactsId`, `companyId`) on their deals
   and leads: a full round lists the assigned ones, then the named ones by id; a round of changes keeps only those; the
   id passes list only those too. REST has no method that reads a user's CRM access
   level, so a manager is who the portal names: [`user.admin`](https://apidocs.bitrix24.com/api-reference/common/users/user-admin.html)
   true, or the head of an active department, [`department.get`](https://apidocs.bitrix24.com/api-reference/departments/department-get.html)
   filtered by `UF_HEAD`. Without the `department` scope the head check is refused and the user counts as an employee.
   Bitrix24 fills `ASSIGNED_BY_ID` with the caller by default ([crm.deal.add](https://apidocs.bitrix24.com/api-reference/crm/deals/crm-deal-add.html)),
   so no deal is unassigned on the portal: unassigned is the owner's list `crm.bitrix24:<portal>.unassigned`. For
   anyone but an administrator, who may choose anyone, cli-core asks `unassigned()` at every sync, which keeps the
   webhook's own user and only users that
   `user.get` with `USER_TYPE: employee` and `ACTIVE: true` does not list (dismissed users, extranet, e-mail and bot
   users), and only the webhook's own user when the `user` scope is missing.
   Outside the sync, phones and e-mails of a contact or company that is not the user's client are the owner's to
   ration (NEED-2487): cli-core's `foreignContacts` strips them from `people` and `organizations` lists and counts
   each one `show` gives in a file under the state folder, at most 100 a UTC day, with b24's `isAdmin` and
   `ownClients` (`src/crm/source.ts`, over `src/crm/clients.ts`) saying who is exempt and whose clients are free;
   `api call` refuses contact, company and lead reads, since a lead holds its own phones and e-mails (NEED-2666; `readsClients` in `src/api-keys.ts`). An administrator, read from `user.admin` once per run, skips all three. A
   department head's own mode, the department's clients without contact data, needs cli-core to take extra users into
   a `mine` scope, and waits for it.
4. **When the portal deletes something.** The local copy is marked deleted and kept, never wiped, and only after a
   full id pass has finished (WC-DATA-7).
5. **Deleting local data.** Per account, through cli-core's shared commands, as every CLI does; there is no command
   of `b24`'s own for it.

### Relationships

Decided 2026-11-07 with the owner's CRM relationships plan; cli-core writes them as a diff that never overrides the
owner (WC-DATA-6) and withdraws what the portal stops reporting (WC-DATA-7). `b24` only maps the portal's fields onto
cli-core's contract (`CrmPerson.organizations`, `CrmItem.people`, `CrmUser`, `CrmDepartment`, `CrmOrganization.own`
and `type`); field names are from the REST 3.0 field pages and the `user.get` and `department.get` pages, not live.

- **Contact → company** ([fields-contact](https://apidocs.bitrix24.com/api-reference/crm/rest-v3/items/fields-contact.html)). REST 3.0
  `companiesId`, first is primary, from the contact list the sync already pages; no
  call per contact. A filter on `companiesId` answers HTTP 500, so `b24` never filters on it. `post` is the
  position. A contact read without `companiesId` leaves its companies as stored.
- **Deal and lead people** ([fields-deal](https://apidocs.bitrix24.com/api-reference/crm/rest-v3/items/fields-deal.html),
  [crm.deal.contact.items.get](https://apidocs.bitrix24.com/api-reference/crm/deals/contacts/crm-deal-contact-items-get.html)). `contactsId` with `contactId` as the primary; `assignedById` is the assignee, which core
  makes the `owner`. `ROLE_ID` of `crm.deal.contact.items.get` is a system field that cannot be set (`0` in every
  example), so no decision-maker or influencer comes from the portal, and `b24` makes no such call.
- **Request budget.** Core takes one request before each source call; every further request the call makes (a
  second page, the lead → deal lookup, the own companies) spends one more through `context.spend()`.
- **A refused scope** carries `scope` in the error's details, from the method's scope, so core's gap names it.
- **Lead → deal** ([fields-lead](https://apidocs.bitrix24.com/api-reference/crm/rest-v3/items/fields-lead.html)). A lead has no field for the deal it became; the deal has `leadId`. Each page of leads costs one
  more `crm.deal.list` with `["leadId", "in", …]`.
- **Users** ([user.get](https://apidocs.bitrix24.com/api-reference/user/user-get.html), [user scope](https://apidocs.bitrix24.com/api-reference/user/user-scope.html)). `user.get` with `USER_TYPE: employee` and no `ACTIVE` filter, so a user who left reaches core inactive
  and loses the own company. A missing `EMAIL` key (no `user_basic`) and a missing `UF_DEPARTMENT` are unknown, not
  empty. When no user row carries `EMAIL`, the source reports a `user_basic` gap through core's `context.gap`:
  employees then have no e-mail and join no mail identity.
- **Departments** ([department.get](https://apidocs.bitrix24.com/api-reference/departments/department-get.html)). `department.get` (scope `department`); `reports-to` is core's department-head derivation,
  `metadata.derived: department-head`. A refused scope fails only this list: core records the gap and changes no
  reporting line. A refusal is REST 2 HTTP 401 `insufficient_scope`, REST 3.0 HTTP 403
  `BITRIX_REST_V3_EXCEPTION_INSUFFICIENTSCOPEEXCEPTION` ([error codes](https://apidocs.bitrix24.com/error-codes.html),
  [REST 3.0](https://apidocs.bitrix24.com/api-reference/rest-v3.html)); the strict fake answers both.
- **Own companies.** A refusal (403 or a missing method) leaves them out as a gap; client companies and their id pass
  still complete. The id pass then lists the own companies the portal last gave, kept in the state folder
  (`crm/<profile>/own-companies.json`), so a refusal never marks them deleted (WC-DATA-7); the gap says so.
- **Own companies, read**
  ([crm.mycompany.basic.list](https://apidocs.bitrix24.com/api-reference/crm/rest-v3/items/crm-my-company-basic-list-rest-v3.html)). REST 3.0 `crm.mycompany.basic.list`, which needs no CRM admin right and takes only `id`,
  `title` and the like, `=` and `in`: read whole by offset at the end of every round of companies, and listed in the
  id pass so it never marks them deleted. `crm.company.*` never returns them.
- **The owner's mark wins** (NEED-2963 A, cli-private#565 slice 2). The sync marks the portal's own companies
  `own_by: crm`; cli-core changes only that mark, never one the owner set (`wcat organizations update --own on|off`).
  A company the owner marks outside the portal also gets the portal's users as employees and, through
  `company-types`, its customers; one he says is not his gets none, though the portal lists it.
- **Company type** ([dictionaries](https://apidocs.bitrix24.com/api-reference/crm/rest-v3/dictionaries/index.html)). `typeId` goes to core as `type`; it means a relationship only through the owner's
  `crm.bitrix24:<portal>.company-types` setting.
- **No parent company, no dates** ([fields-company](https://apidocs.bitrix24.com/api-reference/crm/rest-v3/items/fields-company.html)). Bitrix24 has neither, so neither is stored.
- **On a timer.** `schedule` is cli-core's shared command, mounted as cli-core gives it, so `b24 <profile>
  schedule command <name> --every 1h -- sync` keeps the store fresh. The owner ruled on 2026-11-13 that an agent may
  run `schedule run` and `schedule exec` over MCP, behind their own permission keys. Since cli-core 0.736 MCP no
  longer offers `schedule exec`, cli-core's security fix: it runs only a file in the tool's own schedules folder, and
  an agent runs a saved schedule with `schedule run <name>`. Installing or removing a timer
  stays behind `permissions.mcp.authority`, as in every CLI on cli-core.

### Search

1. **What a search finds.** Stored deal and lead titles, through cli-core's shared commands. For people and
   organizations, a free word in a list query goes to the portal's REST 2 `crm.item.list`, which matches part of a
   name; REST 3.0 matches only whole values.
2. **`search all`.** It finds stored deals and leads beside the other WireCat tools' data.
3. **Without a network.** `deals`, `leads`, `pipelines`, `stages`, `fields` and `store status` read the store, with
   `--offline` too; `sync`, the writes and the portal's own reads (`people`, `organizations`, `products`, `users`,
   `api`) refuse `--offline`.

### Security

1. **Secrets.** The sign-in is the portal's incoming webhook address. Its secret is part of the URL path, so the whole
   address is the secret: kept in the system keyring under `bitrix24-cli` / `token:<profile>`, or in a private file
   with `--credential-storage file`; `WCB24_TOKEN` comes first. It never reaches an error, a log, a run record or the
   output (WC-SECR-6, WC-SECR-7). A webhook acts with the rights of the employee who made it, so
   `session status --check` says whose rights those are: user id, name and whether that user is an admin.
   **A local application** is the second sign-in (owner, 2026-11-11): the owner creates it in their own portal, so
   there is no WireCat app to default to (a WC-SECR-25 exception) and `doctor` reports none. `session start --portal
   <host> --client-id <id>` reads the key hidden, from stdin or from `WCB24_BITRIX24_CLIENT_SECRET`, signs in through
   cli-core's oauth module with the relay page `https://wirecat.dev/webhooks/apps/b24-callback` (the application's "Your
   handler path") and the paste fallback, and exchanges and refreshes at `oauth.bitrix.info` by GET in its own
   `exchange` hook. The entry is `bitrix24-cli` / `oauth:bitrix24:<profile>`: tokens, the code and the key (every
   refresh needs the key), the portal from `client_endpoint` (refused unless it is the portal named) and the signed-in
   user's id. Calls go to `<portal>/rest/` or `/rest/api/` with the token as `auth` in the body. On `expired_token` the
   call is sent once more with a refreshed token, a write too: a refused token did nothing. `WCB24_TOKEN` still comes
   first; otherwise the application's entry, then the webhook's; each `session start` forgets the other kind. Bitrix24
   has no call that revokes a token, so `session end` forgets it on this computer only.
2. **Permissions** follow WC-PERM-22:
   - reads, and an ordinary `create`, `update` and `move`, are `allow`;
   - a delete is `ask`;
   - a write that tells employees something by itself is its own key, `deny` until the owner allows it:
     `crm.assign-others`, checked when a create or update sets `assignedById` to someone other than the webhook's own
     user, whom Bitrix24 then tells they are responsible. The notification is how Bitrix24 is known to behave, not
     yet seen on the owner's portal;
   - `WCB24_READ_ONLY` refuses every write;
   - `api call <method>` checks `api.<method>` and also the key of the command that does the same thing, so
     `api call crm.deal.update` cannot get round `deals.update: deny`. `crm.item.*` with `entityTypeId` 1 to 4 is
     the lead, deal, contact or company. A create or update that sets a stage (`stageId` in any letter case, a
     lead's `STATUS_ID`) also checks `deals.move` and `deals.close`, or the leads' keys, since the stage may be won or
     lost. The other way round, `api.crm.deal.update` is checked by `deals update`, `move` and `close` through
     cli-core's `CrmWrites.alsoChecks`: `deny` stops them before any request, `ask` asks, and `--dry-run` names it.
     The method name is lowercased and loses a `.json` suffix before any key is read. `department.*` also checks
     `users.list` and `crm.mycompany.*` `organizations.list`.
   - `api call` defaults come from an allow list: the reads `b24` makes (`crm`, `catalog`, `user`, `department`,
     `profile` and the method listings) and the four CRM types' create and update are `allow`; a method whose name ends in
     `delete` and every other method are `ask`; the families that reach people, publish or send data out are
     `deny`, reads included, until the owner allows them: `im`, `imopenlines`, `imbot`, `imconnector`, `log.blogpost`,
     `messageservice`, `mailservice`, `telephony`, `voximplant`, `bizproc`, `crm.automation`, `crm.activity`,
     `tasks`, `task`, `user.add`, `disk.file.getexternallink`, `disk.folder.getexternallink`,
     `crm.documentgenerator.document.enablepublicurl`, `documentgenerator.document.enablepublicurl`,
     `crm.invoice.getexternallink`, `salescenter.payment.getpublicurl`, `event.bind` and `batch`, which can hold any
     of them. `api call` answers pass through `withoutFileLinks` (`src/file-links.ts`), and a custom field's file
     value is kept as its id (RISK-2313).
   - Never allowed, whatever the permissions: a bulk or filtered delete. A delete takes one id.
   - Only a Bitrix24 administrator's webhook, whatever the permissions (the owner, 2026-11-10: employees delete
     nothing in the CRM and blank no field): a delete (a method whose name ends in `delete`, `deletefieldvalue` or
     `markdeleted`, so `deals delete`, `leads delete` and `api call`), an update or `.set` that sets a field to
     nothing (`""`, `null`, `[]`, a `0` company, contact or lead link, a multi-field entry with `DELETE: Y`), an
     unbind (a method ending in `.unbind`), a merge of duplicates (`crm.entity.mergeBatch`, any method ending in
     `.merge…`), and `batch`, whose inner calls are query strings. The check is in the transport, where every write passes, and
     asks `user.admin` only when a write falls under it. Whether the field held a value would cost a read per write,
     so any empty value in an update is refused; a create may leave fields empty. These rules stop mistakes; they
     are not a boundary, since the employee's webhook still works outside `b24`.
   - Messages to clients and employees (`im`, `imopenlines`) are not part of slice 1.
3. **A write is sent once.** Each write gets an `operation_id`, goes through cli-core's write guard and is
   journalled (WC-OUT-10, WC-PERM-13). On REST 3.0 the `operation_id` is sent as the `Idempotency-Key` header, but
   the live check of 2026-11-07 saw a repeated create make a second lead, so the write port declares Bitrix24 not
   idempotent and there is no `--operation-id`. A write that got no answer is `outcome_unknown`, and the owner looks
   at the portal before writing again. A write the portal refused for its rate is sent again after the wait: the
   refusal comes before the portal does anything.

### Writes

- Deals, leads, people and organizations are written through cli-core's write port (`CrmWriter`, `src/crm/writer.ts`): `create`, `update`,
  `move`, `close`, `delete`, with the operation id as REST 3.0's `Idempotency-Key`, sent once, then read back whole
  into the store. `close` goes to the first won or lost stage of the record's pipeline; Bitrix24 keeps no close
  reason, so `--reason` is refused. A `--field` that names a standard field (`stageId`, `categoryId`,
  `assignedById`, a lead's `STATUS_ID`, in any letter case) is refused before any request.
- `people` and `organizations` are cli-core's shared `create` and `update`: `--name` (a person's split at the first
  space), `--first-name`, `--last-name`, `--position`, `--owner` and `--field`. A contact's phones and e-mails are set
  only on create: Bitrix24 adds an update's multifield values to the old ones (apidocs data-types#crm_multifield).
- A stage change can start the portal's own automation (robots, business processes), which may write to clients.
  That is the portal owner's set-up, not `b24`'s; `move` stays `allow` by WC-PERM-22, and the owner can set
  `deals.move` and `leads.move` to `ask` or `deny`.
- `activities create comment` (2026-12-03, call notes) is a timeline comment (`crm.timeline.comment.add`). Given
  several records, it is made on the deal or lead first, since a sync reads comments only from deals and leads, and
  bound to the others (`crm.timeline.bindings.bind`); a contact or a company is read first, because a bind checks no
  record exists. It is read back under the sync's id, `comment:<id>`. A comment has no title: `--title` is refused.
  The copy keeps only the deal or lead link after the next sync; the contact link lives in Bitrix24.
- `deals delete` and `leads delete` ask first (cli-core's `CRM_WRITE_DEFAULTS`); `people` and `organizations` have no
  delete.

### Custom fields

- **Definitions.** Every lookup reads two calls that need only read rights: REST 3.0 `crm.<type>.field.list`
  (title, filterable) and REST 2 `crm.<type>.userfield.list` (the real type and a list field's options).
  `field.list` alone shows a list field as `int` with no options. `sync` reads them for all four kinds and cli-core
  keeps them, so `fields list <kind>` and `--field` labels read the store; `people` and `organizations` read them
  once per command run, for every live list and show. A portal that refuses `field.list` still gives the fields from
  `userfield.list`, with no label. No field gets `holds`: a phone or e-mail is a standard `crm_multifield` field, and
  no custom field type holds one (apidocs crm.userfield.types).
- **A list field's value** is its option's label, with the id beside it: `{ "label", "value": "Wholesale",
  "option_id": "45" }`, both arrays for a multiple field. Every other field keeps `{ label, value }`.
- **Names.** A custom field is named by its code or its whole label, ignoring case, spaces and underscores, so
  `lead_source` is `Lead source`. Two fields with one label are refused with their codes, never guessed. The query
  language has no quoted field name, so a label with spaces is `lead_source:web` or `Lead\ source:web`.
- **Lists** filter only by the fields the portal marks `filterable`. Every live list selects all custom fields;
  `--json=…,provider_metadata.<code>` keeps one in the answer. A bare code in `--json` is refused by cli-core's
  field check before `b24` runs.
- **Writes:** `--field "<label or code>=<value>"` sets custom fields only, the name and shape of `gh api --field`.
  cli-core resolves a label by the stored definitions; b24 checks the code and the option against the portal's own.

### The portal's limits

- Bitrix24 allows 2 requests a second with a burst of 50 per portal (5 and 250 on Enterprise), shared by every app
  and webhook. `b24` paces itself with cli-core's `Pacer`, shared by every `b24` process on the portal, whatever
  the profile.
- A refused rate (HTTP 503 `QUERY_LIMIT_EXCEEDED`, or 429 `OPERATION_TIME_LIMIT` for one method) is `rate_limited`
  with how long to wait. A read or a write is tried again a few times, since the portal refused it before doing
  anything. A read is also tried again on a lost answer; a write never is.

### Calls (2026-11-16)

- The portal's call history (`voximplant.statistic.get`, scope `telephony`) is copied by cli-core's `meetings sync`,
  as pbx and beeline-cli copy theirs: one call is one meeting of kind call, under the CRM's own account, so the
  employee is the CRM user's identity (`<portal>/user/<id>`) and the caller is `phone:<E.164>`, which cli-core joins
  to a contact's mobile. The portal's own link to a CRM record (`CRM_ENTITY_*`) is kept in the metadata, never a
  join. Since 2026-12-08 it is also the call's `crmRecord` (cli-core #3840), where a recording rule writes its note;
  a call the portal bound to nothing gets its CRM activity's owner (`crm.activity.get`, once a call per sync, the 3-hour overlap read again), and none
  when the portal refuses that read. The call's zone is the offset of `CALL_START_DATE`, as `Etc/GMT-N`.
- `records lookup --file -` answers the leads, contacts, companies and deals under one number
  (`crm.duplicate.findbycomm`, then one REST 3.0 list per kind for status and time only), for cli-core to choose the
  record a note goes on. A lead or deal is `open` or `closed` by its stage semantics. A converted lead also brings the
  deal and contact whose `leadId` names it: two more lists, only when the number has a converted lead. `--target`
  adds the call's bound record with its status: one more list when the number did not find it, always for a bound
  deal (the duplicate search never returns deals). The deals of every contact found, open or closed, come from one
  more list (a page per 500 deals, newest first) filtered on `contactsId`, which matches any contact on a deal, not
  only the main `contactId` (checked on a live portal, 2026-12-08). An employee who may not read deals still gets the
  rest. A company's own deals are not looked up. The choice is cli-core's, not b24's.
- Only the calls of the users the CRM copy is for (`unassigned`, else the signed-in user); `scope: all` refuses.
- A recording is downloaded only with `download_recordings` or `meetings transcribe`, from `CALL_RECORD_URL`, with no
  redirect. The link holds a token: never stored or printed. No `disk` scope. A portal with an outside telephony
  provider (Beeline cloud PBX, checked live 2026-11-17) links the provider's own host: followed only over https, only
  when every address the host resolves to is public (cli-core `isPublicAddress`), through `hostFetch` for that one
  host, with no portal sign-in. The name is resolved once for the check and again for the request, so a host that
  changes its answer in between is not caught.
- `api call` keeps the whole `voximplant` family denied, the call history too, since its answer holds those links.
- A number without `+` needs `phone_region`: the store's `phone_countries` never decides an identifier.

### Client files (2026-11-19)

- The adapter is `src/crm/files.ts`, cli-core's `CrmSource.files(owner)`; the commands, the store, the limits and
  search are cli-core's. One `crm.item.get` (REST 2, original `UF_` names) gives the record's assignee and its file
  fields; then `crm.documentgenerator.document.list`, `crm.activity.list` (`BINDINGS`, `select: FILES`) and
  `crm.timeline.comment.list`. Each kind the webhook may not read is a gap with its scope; the others still list.
- A field's file is told by its shape (`id` and `urlMachine`), as `fileIdsOf` does. It has no name on the portal:
  listed as the field's label and the file id, so only a PDF's text is read by content.
- A document is its PDF when `pdfId` is set at listing, else its DOCX; never waited for (apidocs: 30-40 s).
- Activity and comment files are Drive files: `disk.file.get` gives the name and size of an activity's (its `FILES`
  has none) and, at each download, `DOWNLOAD_URL`. That an activity's `FILES[].id` is a Drive id is not yet checked
  on a live portal: the owner's webhook has no `disk` scope.
- Checked live on 2026-11-19 (`bin/b24-live --write`): a file field read with original names is a list of
  `{ id, url, urlMachine }`, and its `urlMachine` downloads from the portal's own host, no redirect to another.
  `crm.documentgenerator.document.list` answers with the `crm` scope alone; for a record that does not exist it
  answers `ACCESS_DENIED`. The activity filter by `BINDINGS` is accepted for contacts and companies; that it
  returns only their activities is not checked, since `api call` may not add an activity.
- Every `open` asks for a fresh link and fetches it through `BitrixTransport.openFile`: cli-core's `fetchCrmFile`,
  the portal's host only, redirects too, with the headers apidocs asks for. A portal that redirects a download to
  another host fails it.

## Open questions for the owner

- A `leads` table in cli-core, or leads only as source records: the owner's portal runs its main funnel on leads
  (NEED-2279).
- A cli-base view noun for counts per value, shared by `tasks counts` and a deal funnel (NEED-2280).

**Calls export (2026-11-16).** `calls export` writes calls of other phone systems onto a contact with
`telephony.externalCall.register` and `finish`, which only an application may call (apidocs: "The method works only
in the context of an application"). Three gates, all off by default: `export_calls`, the two methods' `api.*` keys (denied
with the `telephony` family), and the application sign-in. The client must be linked to exactly one contact of the
portal and the employee to one portal user; nothing is guessed. Bitrix24 merges a repeated `register` only within 30
minutes, so b24 keeps `<state>/calls-export/<portal>.json`, written after each step: a call registered but not finished is
finished next time, never registered twice. `--dry-run` reads only the store, never the keyring, so it lists every
portal in the store. Not verified on a portal: whether a call registered with a past `CALL_START_DATE` shows at that
date.
