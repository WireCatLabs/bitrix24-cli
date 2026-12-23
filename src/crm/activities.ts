import { isCliError } from "@wirecat/cli-base"
import { type CrmActivity, type CrmActivityKind, type CrmCallContext, type CrmPage, crmValues } from "@wirecat/cli-core"
import { htmlToText } from "@wirecat/cli-core/mail"
import type { BitrixCaller } from "../bitrix/transport.js"
import { rest3Rows } from "./rows.js"
import { outcomeOf, portalTime, type Raw, yes } from "./values.js"

const { epoch, fieldOf, id, isRaw, rawsOf, text } = crmValues

/** A change made while the last read ran is read again rather than missed: the portal's clock is not ours. */
const OVERLAP_MS = 10 * 60_000

/** CRM owner types (apidocs crm data-types): 1 lead, 2 deal. */
const OWNERS = { "1": "lead", "2": "deal" } as const

/** `TYPE_ID` (apidocs crm.activity.fields): 1 meeting, 2 call, 3 task, 4 e-mail; a to-do is told by its provider. */
const kindOf = (raw: Raw): CrmActivityKind => {
  if (raw.PROVIDER_ID === "CRM_TODO") return "todo"
  return ({ "1": "meeting", "2": "call", "3": "task", "4": "email" } as const)[String(raw.TYPE_ID)] ?? "other"
}

/** `COMMUNICATIONS` (the client's phone or e-mail) is never selected: it would bypass the daily limit on contacts. */
const ACTIVITY_SELECT = [
  "ID",
  "OWNER_ID",
  "OWNER_TYPE_ID",
  "TYPE_ID",
  "PROVIDER_ID",
  "SUBJECT",
  "DESCRIPTION",
  "DESCRIPTION_TYPE",
  "DEADLINE",
  "COMPLETED",
  "RESPONSIBLE_ID",
  "CREATED",
  "LAST_UPDATED",
]

const TASK_SELECT = [
  "ID",
  "TITLE",
  "DESCRIPTION",
  "DEADLINE",
  "STATUS",
  "RESPONSIBLE_ID",
  "CREATED_DATE",
  "CHANGED_DATE",
  "UF_CRM_TASK",
]

/** Task `status` 5 is completed (apidocs tasks.task.list, REAL_STATUS). */
const TASK_DONE = "5"

/** An e-mail's body is HTML when `DESCRIPTION_TYPE` is 3: kept as its text. */
const plain = (raw: Raw): string | null => {
  const body = text(raw.DESCRIPTION)
  return body === null || String(raw.DESCRIPTION_TYPE) !== "3" ? body : text(htmlToText(body))
}

/** The deal or lead an activity's own owner is, if it is one. */
const ownerOf = (raw: Raw): CrmActivity["on"] => {
  const kind = OWNERS[String(raw.OWNER_TYPE_ID) as keyof typeof OWNERS]
  const on = id(raw.OWNER_ID)
  return kind && on ? [{ kind, externalId: on }] : []
}

const activityOf = (raw: Raw, on: CrmActivity["on"] = ownerOf(raw)): CrmActivity | null => {
  const externalId = id(raw.ID)
  const updatedAt = epoch(raw.LAST_UPDATED)
  if (!externalId || on.length === 0 || updatedAt === null) return null
  return {
    externalId: `activity:${externalId}`,
    kind: kindOf(raw),
    subject: text(raw.SUBJECT) ?? "",
    body: plain(raw),
    dueAt: epoch(raw.DEADLINE),
    done: yes(raw.COMPLETED),
    assignee: id(raw.RESPONSIBLE_ID),
    createdAt: epoch(raw.CREATED) ?? updatedAt,
    updatedAt,
    on,
  }
}

/** `D_12` a deal, `L_7` a lead (apidocs tasks fields, ufCrmTask); a task on a contact or company only is left out. */
const boundTo = (value: unknown): CrmActivity["on"] =>
  (Array.isArray(value) ? value : []).flatMap((one) => {
    const match = /^(D|L)_(\d+)$/.exec(String(one))
    return match
      ? [{ kind: match[1] === "D" ? ("deal" as const) : ("lead" as const), externalId: match[2] as string }]
      : []
  })

const taskOf = (raw: Raw): CrmActivity | null => {
  const externalId = id(raw.id)
  const updatedAt = epoch(raw.changedDate)
  const on = boundTo(raw.ufCrmTask)
  if (!externalId || updatedAt === null || on.length === 0) return null
  return {
    externalId: `task:${externalId}`,
    kind: "task",
    subject: text(raw.title) ?? "",
    body: text(raw.description),
    dueAt: epoch(raw.deadline),
    done: String(raw.status) === TASK_DONE,
    assignee: id(raw.responsibleId),
    createdAt: epoch(raw.createdDate) ?? updatedAt,
    updatedAt,
    on,
  }
}

const refused = (error: unknown) =>
  isCliError(error) && (error.code === "permission_error" || error.code === "not_found")

/** The deals and leads whose activities are read, by owner type; absent, those on every deal and lead. */
export interface ActivityOwners {
  deal: readonly string[]
  lead: readonly string[]
  /** The won or lost ones (`deal:12`): their comments are read only after a change. */
  closed?: ReadonlySet<string>
  /** When each (`deal:12`) last changed. */
  changed?: ReadonlyMap<string, number>
}

type OwnerKind = "deal" | "lead"
const OWNER_KINDS: readonly OwnerKind[] = ["deal", "lead"]
const isOwner = (owners: ActivityOwners, one: CrmActivity["on"][number]) =>
  (one.kind === "deal" || one.kind === "lead") && owners[one.kind].includes(one.externalId)

/** The deals and leads assigned to these users: the ones a `mine` copy keeps. */
export const ownersOf = async (caller: BitrixCaller, assignees: readonly number[]): Promise<ActivityOwners> => {
  const closed = new Set<string>()
  const changed = new Map<string, number>()
  const listed = async (type: "deal" | "lead") => {
    const params = {
      select: ["id", "stageSemanticId", "updatedTime"],
      filter: [["assignedById", "in", assignees]],
      order: { id: "ASC" },
    }
    const { items } = await rest3Rows(caller, `crm.${type}.list`, params, 500)
    return items.flatMap((raw) => {
      const one = id(raw.id)
      if (one === null) return []
      if (outcomeOf(raw.stageSemanticId) !== "open") closed.add(`${type}:${one}`)
      changed.set(`${type}:${one}`, epoch(raw.updatedTime) ?? 0)
      return [one]
    })
  }
  return { deal: await listed("deal"), lead: await listed("lead"), closed, changed }
}

/**
 * An activity found by its bindings may belong to a contact or company, as an e-mail often is (FIND-2594), or to a deal
 * or lead this copy does not read, and only be bound to one it does: its deals and leads are then asked for, one
 * request each.
 */
const boundActivity = async (caller: BitrixCaller, raw: Raw, owners: ActivityOwners) => {
  const own = ownerOf(raw)
  if (own.some((one) => isOwner(owners, one))) return activityOf(raw, own)
  const answer = await caller.call("crm.activity.binding.list", { activityId: Number(raw.ID) })
  const on = rawsOf(answer.result).flatMap((one) => {
    const kind = OWNERS[String(one.entityTypeId) as keyof typeof OWNERS]
    const externalId = id(one.entityId)
    return kind && externalId ? [{ kind, externalId }] : []
  })
  return activityOf(raw, on)
}

/** Ids per `BINDINGS` or `UF_CRM_TASK` filter: one list per this many deals or leads. */
const OWNERS_PER_READ = 50

interface Group {
  kind: OwnerKind
  ids: string[]
  /** The last row read of it: an id, or a comment's offset. */
  after: number
}

/**
 * The group of deals or leads a page reads, named in the cursor by its ids (`<list>:deal:<first>-<last>:<after>`):
 * they are listed anew by the run that resumes a round, and a place in the list would then skip some. Any other cursor
 * starts the list over.
 */
const groupOf = (owners: ActivityOwners, page: string, size: number): Group | undefined => {
  const [, kind, first, last, after] = /^\w+:(deal|lead):(\d+)-(\d+):(\d+)$/.exec(page) ?? []
  if (kind === undefined) return groupAfter(owners, "deal", 0, size)
  const at = kind as OwnerKind
  const ids = owners[at].filter((one) => Number(one) >= Number(first) && Number(one) <= Number(last))
  return ids.length ? { kind: at, ids, after: Number(after) } : groupAfter(owners, at, Number(last), size)
}

const groupAfter = (owners: ActivityOwners, kind: OwnerKind, last: number, size: number): Group | undefined => {
  for (const one of OWNER_KINDS.slice(OWNER_KINDS.indexOf(kind))) {
    const ids = owners[one].filter((id) => one !== kind || Number(id) > last).sort((a, b) => Number(a) - Number(b))
    if (ids.length) return { kind: one, ids: ids.slice(0, size), after: 0 }
  }
  return undefined
}

const pageOf = (list: string, { kind, ids, after }: Group) => `${list}:${kind}:${ids[0]}-${ids.at(-1)}:${after}`

/** The page after `group`, read to its end; undefined after the last. */
const pageAfter = (list: string, owners: ActivityOwners, { kind, ids }: Group, size: number) => {
  const next = groupAfter(owners, kind, Number(ids.at(-1)), size)
  return next && pageOf(list, next)
}

/** A comment's text keeps its words: `[B]`, `[URL=…]` and the other BB codes are dropped, a link's address too. */
const words = (value: unknown) => text(String(value ?? "").replace(/\[\/?[a-z]+(=[^\]]*)?\]/gi, ""))

/** A timeline comment as the sync and `activities create comment` both keep it, under one id. */
export const commentOf = (raw: Raw, on: CrmActivity["on"]): CrmActivity | null => {
  const externalId = id(raw.ID)
  const createdAt = epoch(raw.CREATED)
  if (!externalId || createdAt === null) return null
  return {
    externalId: `comment:${externalId}`,
    kind: "comment",
    subject: "",
    body: words(raw.COMMENT),
    done: true,
    assignee: id(raw.AUTHOR_ID),
    createdAt,
    updatedAt: createdAt,
    on,
  }
}

/** One page of `crm.timeline.comment.list`, fixed by the portal (apidocs crm.timeline.comment.list). */
const COMMENTS_PAGE = 50

/** As far back as cli-core's first read of activities. */
const COMMENT_DAYS = 90

/**
 * The timeline comments on the open deals and leads, and on the closed ones changed since `since`. The portal gives
 * them one deal or lead per request and ignores a filter on their id or time (seen live 2026-11-13), so each is read
 * whole, by offset. A comment is not a change of its deal, so one on a deal closed and left alone waits until the deal
 * changes: a changed deal's comments are kept from the last `COMMENT_DAYS`, any other's from `since`.
 */
const readComments = async (
  caller: BitrixCaller,
  all: ActivityOwners | null,
  started: number,
  since: number,
  page: string,
): Promise<CrmPage<CrmActivity>> => {
  const done: CrmPage<CrmActivity> = { items: [], hasMore: false, cursor: String(started) }
  if (!all) return done
  const from = since - OVERLAP_MS
  const changedAt = (kind: OwnerKind, one: string) => all.changed?.get(`${kind}:${one}`) ?? 0
  const read = (kind: OwnerKind) =>
    all[kind].filter((one) => !all.closed?.has(`${kind}:${one}`) || changedAt(kind, one) >= from)
  const owners = { deal: read("deal"), lead: read("lead") }
  const group = groupOf(owners, page, 1)
  const externalId = group?.ids[0]
  if (!group || externalId === undefined) return done
  const { kind, after } = group
  const answer = await caller.call("crm.timeline.comment.list", {
    filter: { ENTITY_ID: Number(externalId), ENTITY_TYPE: kind },
    select: ["ID", "CREATED", "AUTHOR_ID", "COMMENT"],
    order: { ID: "ASC" },
    start: after,
  })
  const rows = rawsOf(answer.result)
  const oldest = changedAt(kind, externalId) >= from ? Math.min(from, started - COMMENT_DAYS * 86_400_000) : from
  const items = rows
    .map((raw) => commentOf(raw, [{ kind, externalId }]))
    .filter((one): one is CrmActivity => one !== null && one.createdAt >= oldest)
  const nextCursor =
    rows.length === COMMENTS_PAGE && answer.next !== undefined
      ? pageOf("comment", { ...group, after: after + COMMENTS_PAGE })
      : pageAfter("comment", owners, group, 1)
  return nextCursor ? { items, hasMore: true, nextCursor } : { ...done, items }
}

/**
 * The activities on deals and leads, then the tasks bound to them, changed since `since`: REST 2 lists, paged by id
 * (`activity:<last id>`, then `task:<last id>`) so a row changed mid-read never shifts the rest. With `owners`, only
 * the activities and tasks bound to those, `OWNERS_PER_READ` at a time, then their timeline comments (`groupOf`): a
 * first read of a large portal otherwise lists every activity and task of 90 days to keep a few (PERF-106, DEBT-348).
 * A webhook without the `task` scope still reads the activities and comments; the tasks are a gap.
 */
export const readActivities = async (
  caller: BitrixCaller,
  started: number,
  since: number,
  page: string | undefined,
  context?: CrmCallContext,
  owners?: () => Promise<ActivityOwners>,
): Promise<CrmPage<CrmActivity>> => {
  const changedAfter = portalTime(since - OVERLAP_MS)
  const at = page ?? "activity"
  const list = at.split(":")[0]
  const all = owners ? await owners() : null
  if (list === "comment") return readComments(caller, all, started, since, at)
  const group = all ? groupOf(all, at, OWNERS_PER_READ) : null
  const after = group ? group.after : Number(at.split(":").at(-1)) || 0
  /** Where the read goes from the last row of a page: on in the list or the group, to the next group, or on to `end`. */
  const following = (name: string, items: CrmActivity[], lastId: string | null, end: CrmPage<CrmActivity>) => {
    const next =
      !all || !group
        ? lastId && `${name}:${lastId}`
        : lastId
          ? pageOf(name, { ...group, after: Number(lastId) })
          : pageAfter(name, all, group, OWNERS_PER_READ)
    return next ? { items, hasMore: true as const, nextCursor: next } : { ...end, items }
  }
  if (list === "activity") {
    const end: CrmPage<CrmActivity> = { items: [], hasMore: true, nextCursor: "task:0" }
    if (all && !group) return end
    const answer = await caller.call("crm.activity.list", {
      order: { ID: "ASC" },
      filter: {
        ">ID": after,
        ...(group
          ? {
              BINDINGS: group.ids.map((owner) => ({
                OWNER_TYPE_ID: group.kind === "deal" ? 2 : 1,
                OWNER_ID: Number(owner),
              })),
            }
          : { "@OWNER_TYPE_ID": [1, 2] }),
        ">=LAST_UPDATED": changedAfter,
      },
      select: ACTIVITY_SELECT,
      start: 0,
    })
    const rows = rawsOf(answer.result)
    const items = (
      all ? await Promise.all(rows.map((raw) => boundActivity(caller, raw, all))) : rows.map((raw) => activityOf(raw))
    ).filter((one): one is CrmActivity => one !== null)
    return following("activity", items, id(rows.at(-1)?.ID), end)
  }
  const end: CrmPage<CrmActivity> = all
    ? { items: [], hasMore: true, nextCursor: "comment:0" }
    : { items: [], hasMore: false, cursor: String(started) }
  if (all && !group) return end
  let answer: Awaited<ReturnType<BitrixCaller["call"]>>
  try {
    answer = await caller.call("tasks.task.list", {
      order: { ID: "asc" },
      // Without a copy's deals and leads, tasks bound to neither are dropped here: no filter asks for a binding's type.
      filter: {
        ">ID": after,
        ">=CHANGED_DATE": changedAfter,
        // A binding to a deal is `D_<id>`, to a lead `L_<id>`; the filter takes a list of them (seen live 2026-11-13).
        ...(group ? { UF_CRM_TASK: group.ids.map((one) => `${group.kind === "deal" ? "D" : "L"}_${one}`) } : {}),
      },
      select: TASK_SELECT,
      start: 0,
    })
  } catch (error) {
    if (!refused(error)) throw error
    const scope = isCliError(error) ? error.details?.scope : undefined
    context?.gap({
      kind: "activities",
      message: "the sign-in may not read Bitrix24 tasks (the task scope): the activities were read, the tasks were not",
      ...(typeof scope === "string" ? { scope } : { scope: "task" }),
    })
    return end
  }
  const tasks = rawsOf(fieldOf(answer.result, "tasks")).filter(isRaw)
  const items = tasks.map(taskOf).filter((one): one is CrmActivity => one !== null)
  return following("task", items, id(tasks.at(-1)?.id), end)
}
