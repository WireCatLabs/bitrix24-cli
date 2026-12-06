# Calls

Keep your calls on Bitrix24's phones on your computer, with what was said as text, in the same local store as the
client's deals, messages and mail. The portal keeps its calls in its call history (Telephony → Call history), and
`b24` copies them from there.

An agent then tells you when a client last called, how the call ended and what was said on it. Calls from another
phone system can also land on the client's contact in Bitrix24, so the CRM shows them too.

`meetings sync` copies the calls into the WireCat local store, and every `sync` does it too. `meetings transcribe`
turns the recordings into text with a speech model that runs on this computer, or with the transcription service you
chose for every WireCat tool (`wcat models speech show`). `calls export` writes other phone
systems' calls into Bitrix24. You need the webhook's `telephony` scope.

**On this page:**

1. [Before the first sync](#before-the-first-sync)
2. [Copy the calls](#copy-the-calls)
3. [The client and the employee](#the-client-and-the-employee)
4. [Recordings](#recordings)
5. [Turn calls into text](#turn-calls-into-text)
6. [Permissions](#permissions)
7. [Write other phone systems' calls into Bitrix24](#write-other-phone-systems-calls-into-bitrix24)

## Before the first sync

The webhook needs the `telephony` scope, besides `crm`, `user_basic` and `department`. Edit the webhook in Developer
resources → Integrations, tick Telephony, and save. A local application needs the same scope on its card.
The employee who made the webhook also needs the portal's right to view call statistics.

Copying calls only reads. No command places a call or changes a line. Only `calls export`, off until you turn it
on, writes to the portal: see [Write other phone systems' calls into Bitrix24](#write-other-phone-systems-calls-into-bitrix24).

## Copy the calls

`b24 work sync` copies the calls after the CRM, and says how many under its answer. If they cannot be copied, for
example because the webhook has no telephony scope, it says why in a note and the CRM sync still succeeds. To leave
the calls out of `sync`: `b24 work config set sync_calls false`. `meetings sync` copies only the calls:

```sh
b24 work meetings sync                                   # calls since the last sync, the first reads 30 days
b24 work meetings sync --since-time 2026-11-01T00:00:00Z # calls from a date on
b24 work meetings list                                   # newest first: stored calls and the portal's, never stored
b24 work meetings list --backend archive                 # the store only, offline too
b24 work meetings show 12                                # one call: who, when, how it ended
```

Each call is a meeting of kind call. Its title is "Incoming call" or "Outgoing call": the client's number is not in
the title or the description, so it does not reach a model with every prompt. The call keeps its direction, the
client's number (`call.client_phone`), the employee and their name, how long they talked, and how it ended:
answered, not answered, busy or failed. It also keeps the CRM
contact, company or lead the portal linked the call to, and the call's CRM activity, as numbers to look up.

### Find a colleague's call

`meetings sync` copies only the calls of the users the CRM sync covers. To find a colleague's call on the portal,
search it with `meetings list --backend server` and the shared query language. It reads the portal and stores
nothing; each row's `provider_id` is the call's `CALL_ID`. The portal shows the webhook's user the calls their
"Call statistics — View" right allows, so a user who may see only their own calls finds only those.

```sh
b24 work users list                                       # the employees and their ids
b24 work meetings list --backend server 'manager:10365 started_at>=2026-11-20'
b24 work meetings list --backend server 'manager:10365 started_at:[2026-11-20 TO 2026-11-25] duration_ms>20000'
b24 work meetings sync --meeting <CALL_ID>                # copy that one call, with its recording
```

`manager:` is the employee's user id, `started_at` the start time, `duration_ms` the call's length in milliseconds,
`provider_id` the `CALL_ID`; the portal gets these four and the store's query does the rest. The newest calls come
first, at most a few pages per search: narrow `started_at` when the answer says it may be incomplete. There is no
recording filter yet. The search needs no `api` permission. Use `meetings sync --meeting` to copy a call you found:
`meetings sync --query` copies them too, but without the employee's name.

A first sync on a busy line reads many pages before it saves anything. If it stops at its time limit, give it a
shorter window or more time: `meetings sync --since-time 7d`, or `--timeout 5m`.

Each sync reads again the three hours before the last one, so a call that was still going on is found the next time.
A timer that runs `sync` keeps the calls up to date too.

### Whose calls

The same rule as for deals: a copy is never the whole portal. `meetings sync` copies the calls of the signed-in user,
or of the users you chose in `crm.bitrix24:<portal>.unassigned` (see [Whose deals and leads](usage.md#whose-deals-and-leads)).
Its answer says whose calls it read in `calls_of` (the scope, the user ids, and the setting that chose them). A sync
that found no call adds a warning with the command that copies colleagues' calls too, and the one for a single call.

One call you name by its id is copied whoever took it, with its people and, with `download_recordings` on, its
recording:

```sh
b24 work meetings sync --meeting externalCall.1234   # the call's CALL_ID
b24 work meetings show externalCall.1234             # reads it from the portal and stores nothing
```

## The client and the employee

The employee on a call is the same person as the portal's user in your copy: their calls show on that person.

The client is found by their number. A number the portal writes with `+` is read as it is. A number without `+`, such
as `79000000001`, needs its country:

```sh
b24 work config set phone_region ru        # or several: ru,kz
b24 work meetings sync --rescan            # read the calls again with it; each keeps one client
```

Without `phone_region`, or when two of its countries read a number differently, the number is kept as written and
joins nobody. With it, a call from a mobile number joins the contact, the WhatsApp or Telegram account, or the
calls from another phone system that have the same number. A landline joins nobody on its own: an office line is
everyone's who works there.

The number finds only a contact or lead your copy holds, which `sync` takes from the users you chose in `unassigned`,
else from you. A lead with no contact is a client of its own, named as the lead names them, so a call from its
mobile joins it; several leads from one number are one client. Leads copied by an older b24 have no phone yet:
`b24 work sync --rescan` reads them again.
A colleague's call copied with `--meeting` finds their client only once that colleague is in `unassigned` (an
administrator's webhook may choose any employee) and `b24 work sync` has run. The portal's own link from a call to a
CRM record is shown in the call's metadata, never used to join: a contact copied only for it would leave the copy at
the next sync, which keeps just the chosen users' clients.

```sh
wcat context person:12        # the client's history: messages, mail and calls, newest first
```

## Recordings

Recordings stay on the portal unless you ask for them:

```sh
b24 work config set download_recordings true
b24 work meetings sync         # downloads the recording of each new call
```

Each recording is saved in b24's state folder, under `recordings/<profile>/`, readable only by you. `meetings show`
gives its path as `local_path`, and WireCat Desktop plays it. A recording can be a few megabytes per call: check the
space before you turn this on for a busy line.

The link the portal gives for a recording holds an access token. b24 follows it right after reading it, with no
redirect, and never saves or prints it. When your telephony provider keeps the recordings itself, as a Beeline cloud PBX
does, the link leads to the provider's server. b24 follows such a link only over https and only to an address on the
public internet, never to this computer or your local network, and sends nothing of your Bitrix24 sign-in with it.

## Turn calls into text

The text is made on this computer with a local speech model: no recording leaves it, unless you chose a
transcription service for every WireCat tool with `wcat models speech set openai`. Then the speech goes to that
service, and the run says so on stderr before the first call is sent; `wcat models speech set local` brings it back.
With `--offline` nothing leaves this computer: a chosen service is refused, and only the calls whose recordings
`download_recordings` kept are transcribed; the others are listed as failed with `offline.refused`.

```sh
b24 models download gigaam-v3        # once, a few hundred megabytes
b24 work meetings transcribe         # calls of five seconds or more with no text yet, newest first
b24 work meetings transcript 12      # one call's text
```

In a terminal a run has 15 minutes unless you give `--timeout`; an agent's run over MCP has 45 seconds. Near that limit it stops on its own and keeps every transcript it
finished. Its answer names the calls it finished and the command that transcribes the rest.

A recording kept by `download_recordings` is read from this computer. Any other is downloaded for the
transcription, and kept only when `download_recordings` is on. Bitrix24 does not say which side of a stereo
recording is the employee, and it is not always the same channel. So each call is read on its own, as a guess:
whoever speaks first answered the phone. On an incoming call that is the employee, on an outgoing call the client.
The text names them "Manager (employee's name)" and "Client". A voice menu, or a word the model heard in silence,
can make the guess wrong. A callback or informational call, a channel with no speech, or a recording without two
channels keeps "Channel 1" and "Channel 2". So does a call whose two sides first speak more than 10 seconds apart:
that recording most likely started mid-conversation, and the first voice is not the one who answered. A long hold
before the answer keeps the numbers too. A call of more
than an hour is skipped.

## Permissions

Each command has its own key: `meetings.sync`, `meetings.transcribe`, `meetings.list` and so on. To stop agents from
copying calls:

```sh
b24 work config set permissions.meetings.sync deny
```

`api call voximplant.statistic.get` stays denied: its answer holds the recording links with their tokens. See
[Permissions](permissions.md).

## Write other phone systems' calls into Bitrix24

Calls from another phone system, such as pbx, can land on the client's contact in Bitrix24, so the CRM shows them
beside the portal's own calls. It is off until you turn it on, and it writes each call once.

Bitrix24 lets only an application write a call, not a webhook. Sign the profile in as a local application first
([with a local application](installation.md#with-a-local-application)), with your portal's host and Application ID in place
of these examples:

```sh
b24 work session start --portal example.bitrix24.ru --client-id local.0123abcd.45678901
```

Then turn it on and allow its two methods:

```sh
b24 work config set export_calls true
b24 work config set permissions.api.telephony.externalcall.register allow
b24 work config set permissions.api.telephony.externalcall.finish allow
b24 work calls export --since-time 7d --dry-run   # each call, the fields it would send, where it would land
b24 work calls export --since-time 7d
```

A call lands only when its client is linked to exactly one contact of this portal, and its employee to one portal
user (`wcat people link` links them). Any other call is listed as skipped, with the reason. The portal's own calls
are skipped: they are in Bitrix24 already.

Each call is registered and finished with `telephony.externalCall.register` and `telephony.externalCall.finish`, with
no new CRM record, no call card and no chat message. b24 keeps the calls it wrote in its state folder, under
`calls-export/<portal>.json`, so a second run never writes a call again. Bitrix24 itself only notices a repeat within 30
minutes.

To stop it: `b24 work config set export_calls false`. Nothing written to the portal is taken back.
