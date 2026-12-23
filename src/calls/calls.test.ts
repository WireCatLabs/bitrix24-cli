import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { mcpOverStdio } from "@wirecat/cli-core/testing"
import { beforeEach, describe, expect, it } from "vitest"
import { run } from "../program.js"
import { openB24Store } from "../store.js"
import { seededCrm } from "../testing/fake-crm.js"
import type { PortalCall, Reply } from "../testing/fake-portal.js"
import { ok } from "../testing/fake-portal.js"
import { b24, signedIn } from "../testing/harness.js"

const HOST = "example.bitrix24.test"
const LINK = `https://${HOST}/rest/download.json?auth=fakeauth0&token=faketoken0`
const AUDIO = "ID3-fake-recording-bytes"

/** One row as apidocs voximplant-statistic-get shows it: numbers as strings. */
const row = (id: number, fields: Record<string, unknown> = {}) => ({
  ID: String(id),
  CALL_ID: `externalCall.${id}`,
  PORTAL_USER_ID: "7",
  PORTAL_NUMBER: "reg123",
  PHONE_NUMBER: "+79000000001",
  CALL_TYPE: "2",
  CALL_DURATION: "125",
  CALL_START_DATE: "2026-11-10T10:00:00+03:00",
  CALL_FAILED_CODE: "200",
  CALL_FAILED_REASON: "Success call",
  CRM_ENTITY_TYPE: "CONTACT",
  CRM_ENTITY_ID: "100",
  CRM_ACTIVITY_ID: "500",
  CALL_RECORD_URL: null,
  RECORD_FILE_ID: null,
  ...fields,
})

/** A portal whose call history answers by `>ID`, as the docs page's keyset paging reads it. */
const history =
  (rows: Record<string, unknown>[]) =>
  (call: PortalCall): Reply => {
    const filter = (call.body.FILTER ?? {}) as Record<string, unknown>
    if (filter.CALL_ID) return ok(rows.filter((one) => one.CALL_ID === filter.CALL_ID))
    const after = Number(filter[">ID"] ?? 0)
    const users = (filter.PORTAL_USER_ID as number[] | undefined)?.map(String)
    return ok(
      rows
        .filter((one) => Number(one.ID) > after && (!users || users.includes(String(one.PORTAL_USER_ID))))
        .slice(0, 2),
    )
  }

const portalWith = (
  rows: Record<string, unknown>[],
  more: Record<string, Reply | Reply[] | ((call: PortalCall) => Reply)> = {},
) => seededCrm({ "voximplant.statistic.get": history(rows), ...more })

// Each test sets its own settings; the config folder is the file's, not the test's.
beforeEach(() => rmSync(process.env.WCB24_CONFIG_DIR as string, { recursive: true, force: true }))

const statistic = (portal: { calls: PortalCall[] }) =>
  portal.calls.filter(({ method }) => method === "voximplant.statistic.get")

describe("meetings sync imports the portal's calls", () => {
  it("reads the signed-in user's calls by id, and keeps each one's direction, number and outcome", async () => {
    const portal = portalWith([
      row(1),
      row(2, { CALL_TYPE: "1", PHONE_NUMBER: "+79000000002", CALL_FAILED_CODE: "304", CALL_DURATION: "0" }),
      row(3, { PORTAL_USER_ID: "9" }),
    ])
    const ran = await b24(["work", "meetings", "sync", "--since-time", "2026-11-01T00:00:00Z", "--json"], { portal })
    expect(ran.code, ran.err).toBe(0)
    const sent = statistic(portal).map(({ body }) => body)
    expect(sent[0]).toMatchObject({
      FILTER: { ">=CALL_START_DATE": expect.stringMatching(/^2026-1[01]-/), PORTAL_USER_ID: [7] },
      SORT: "ID",
      ORDER: "ASC",
      start: 0,
    })
    expect(sent[1]?.FILTER).toMatchObject({ ">ID": 2 })
    const listed = (await b24(["work", "meetings", "list", "--json"], { portal })).json() as {
      items: { title: string; provider_id: string; call: { direction: string; client_phone: string } }[]
    }
    expect(
      listed.items.map(({ provider_id, title, call }) => [provider_id, title, call.direction, call.client_phone]),
    ).toEqual([
      ["externalCall.1", "Incoming call", "in", "+79000000001"],
      ["externalCall.2", "Outgoing call", "out", "+79000000002"],
    ])
    const shown = (await b24(["work", "meetings", "show", "1", "--backend", "archive", "--json"])).json() as {
      item: { participants: { role: string; name: string | null }[] }
    }
    expect(shown.item.participants.map(({ role, name }) => [role, name])).toEqual([
      ["client", null],
      ["manager", "Example Owner"],
    ])
  })

  it("says how each call ended, and keeps no person for a hidden number", async () => {
    const portal = portalWith([
      row(1, { CALL_FAILED_CODE: "486", CALL_DURATION: "0" }),
      row(2, { CALL_TYPE: "4", CALL_FAILED_CODE: "OTHER", CALL_FAILED_REASON: "Line error", CALL_DURATION: "0" }),
      row(3, { PHONE_NUMBER: "anonymous", CALL_FAILED_CODE: "603-S", CALL_DURATION: "0" }),
    ])
    expect((await b24(["work", "meetings", "sync", "--json"], { portal })).code).toBe(0)
    const listed = (await b24(["work", "meetings", "list", "--json"])).json() as {
      items: { description: string; participants_count: number }[]
    }
    expect(listed.items.map(({ description, participants_count }) => [description, participants_count])).toEqual([
      ["Incoming call: busy.", 2],
      ["Outgoing call: failed (Line error).", 2],
      ["Incoming call: not answered.", 1],
    ])
  })

  it("reads a number without + in the profile's phone_region, and leaves it as written without one", async () => {
    const rows = [row(1, { PHONE_NUMBER: "79000000001" }), row(2, { PHONE_NUMBER: "89000000001" })]
    await b24(["work", "meetings", "sync", "--json"], { portal: portalWith(rows) })
    const store = await openB24Store(process.env)
    const before = (await store.meetings.meetings({ accountId: 1 })).map((one) => one.clientPhone)
    await store.close()
    expect(before.every((phone) => phone === "79000000001" || phone === "89000000001")).toBe(true)
    expect((await b24(["work", "config", "set", "phone_region", "ru"])).code).toBe(0)
    await b24(["work", "meetings", "sync", "--rescan", "--json"], { portal: portalWith(rows) })
    const listed = (await b24(["work", "meetings", "list", "--json"])).json() as {
      items: { call: { client_phone: string } }[]
    }
    expect(listed.items.map((one) => one.call.client_phone)).toEqual(["+79000000001", "+79000000001"])
    const after = await openB24Store(process.env)
    const calls = await after.meetings.meetings({ accountId: 1 })
    const clients = await Promise.all(
      calls.map(async ({ id }) =>
        (await after.meetings.meeting(id))?.participants.filter(({ role }) => role === "client"),
      ),
    )
    await after.close()
    expect(clients.map((one) => one?.length)).toEqual([1, 1])
  })

  it("keeps the record the portal bound each call to, else its activity's, and the portal's zone", async () => {
    const portal = portalWith(
      [
        row(1, { CRM_ENTITY_TYPE: "LEAD", CRM_ENTITY_ID: "31" }),
        row(2, { CRM_ENTITY_TYPE: "", CRM_ENTITY_ID: "", CRM_ACTIVITY_ID: "501" }),
        row(3, { CRM_ENTITY_TYPE: "", CRM_ENTITY_ID: "", CRM_ACTIVITY_ID: "0" }),
        row(4, {
          CRM_ENTITY_TYPE: "",
          CRM_ENTITY_ID: "",
          CRM_ACTIVITY_ID: "502",
          CALL_START_DATE: "2026-11-10T10:00:00+05:30",
        }),
      ],
      {
        // apidocs crm.activity.get: the owner of the call's activity, OWNER_TYPE_ID 3 a contact.
        "crm.activity.get": ({ body }) =>
          body.id === 501
            ? ok({ ID: "501", OWNER_TYPE_ID: "3", OWNER_ID: "100" })
            : { status: 403, body: { error: "ACCESS_DENIED", error_description: "Access denied" } },
      },
    )
    const ran = await b24(["work", "meetings", "sync", "--since-time", "2026-11-01T00:00:00Z", "--json"], { portal })
    expect(ran.code, ran.err).toBe(0)
    const store = await openB24Store(process.env)
    const calls = await store.meetings.meetings({ accountId: 1 })
    await store.close()
    const byId = new Map(calls.map((one) => [one.externalId, one]))
    expect(byId.get("externalCall.1")?.metadata?.crmRecord).toEqual({ kind: "lead", externalId: "31" })
    expect(byId.get("externalCall.2")?.metadata?.crmRecord).toEqual({ kind: "person", externalId: "100" })
    expect(byId.get("externalCall.3")?.metadata?.crmRecord).toBeNull()
    expect(byId.get("externalCall.4")?.metadata?.crmRecord).toBeUndefined()
    expect(byId.get("externalCall.1")?.timezone).toBe("Etc/GMT-3")
    expect(byId.get("externalCall.4")?.timezone).toBeNull()
  })

  it("says whose calls it read, and at none names the owner's command to widen it and --meeting", async () => {
    const portal = portalWith([row(1, { PORTAL_USER_ID: "9" })])
    const ran = await b24(["work", "meetings", "sync", "--json"], { portal })
    expect(ran.code, ran.err).toBe(0)
    const none = ran.json() as { item: { meetings: number; calls_of: unknown; warnings: { message: string }[] } }
    expect(none.item.meetings).toBe(0)
    expect(none.item.calls_of).toEqual({ scope: "mine", users: [7], chosen_in: null })
    const [warning] = none.item.warnings
    expect(warning?.message).toContain("portal user 7 (the signed-in user)")
    expect(warning?.message).toContain(`b24 work config set crm.bitrix24:${HOST}.unassigned <their user ids>,7`)
    expect(warning?.message).toContain("b24 work meetings sync --meeting <CALL_ID>")

    expect((await b24(["work", "config", "set", `crm.bitrix24:${HOST}.unassigned`, "7,9", "--json"])).code).toBe(0)
    const wide = (await b24(["work", "meetings", "sync", "--rescan", "--json"], { portal })).json() as {
      item: { meetings: number; calls_of: unknown; warnings: unknown[] }
    }
    expect(wide.item.meetings).toBe(1)
    expect(wide.item.calls_of).toMatchObject({ scope: "mine", chosen_in: `crm.bitrix24:${HOST}.unassigned` })
    expect(wide.item.warnings).toEqual([])
  })

  it("refuses a stored scope of all, as the CRM sync does", async () => {
    expect((await b24(["work", "config", "set", `crm.bitrix24:${HOST}.scope`, "all"])).code).toBe(0)
    const portal = portalWith([row(1)])
    const ran = await b24(["work", "meetings", "sync", "--json"], { portal })
    expect(ran.code).not.toBe(0)
    expect(ran.err).toContain("bitrix.scope-all-refused")
    expect(statistic(portal)).toHaveLength(0)
  })
})

describe("recordings", () => {
  const recorded = row(1, { CALL_RECORD_URL: LINK, RECORD_FILE_ID: 42 })
  const audio: Reply = { text: AUDIO, headers: { "content-type": "audio/mpeg" } }

  it("are not downloaded unless download_recordings is on", async () => {
    const portal = portalWith([recorded], { "download.json": audio })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    expect(portal.calls.some(({ method }) => method === "download.json")).toBe(false)
  })

  it("are kept for the owner only and named as the call's file; the link with its token is stored nowhere", async () => {
    expect((await b24(["work", "config", "set", "download_recordings", "true"])).code).toBe(0)
    const portal = portalWith([recorded], { "download.json": audio })
    expect((await b24(["work", "meetings", "sync", "--json"], { portal })).code).toBe(0)
    const folder = join(process.env.WCB24_STATE_DIR as string, "recordings", "work")
    expect(readdirSync(folder)).toEqual(["externalCall.1.mp3"])
    expect(readFileSync(join(folder, "externalCall.1.mp3"), "utf8")).toBe(AUDIO)
    // Windows has no POSIX mode bits: Node reports 0o666 for any writable file.
    if (process.platform !== "win32") expect(statSync(join(folder, "externalCall.1.mp3")).mode & 0o777).toBe(0o600)
    const shown = (await b24(["work", "meetings", "show", "1", "--json"])).json() as {
      item: { attachments: { local_path: string; mime: string }[] }
    }
    expect(shown.item.attachments).toEqual([
      expect.objectContaining({ local_path: join(folder, "externalCall.1.mp3"), mime: "audio/mpeg" }),
    ])
    expect(readFileSync(process.env.MESSAGING_STORE as string).includes("faketoken0")).toBe(false)
    // A second sync reads the kept file, never the portal's link again.
    await b24(["work", "meetings", "sync", "--rescan", "--json"], { portal })
    expect(portal.calls.filter(({ method }) => method === "download.json")).toHaveLength(1)
  })

  it("leave the sync incomplete when one cannot be written here, and the answer names its call", async () => {
    await b24(["work", "config", "set", "download_recordings", "true"])
    const folder = join(process.env.WCB24_STATE_DIR as string, "recordings", "work")
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(dirname(folder), { recursive: true })
    writeFileSync(folder, "a file in the folder's place")
    try {
      const portal = portalWith([row(1, { CALL_RECORD_URL: LINK }), row(2)], {
        "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
      })
      const ran = await b24(["work", "meetings", "sync", "--json"], { portal })
      expect(ran.code, ran.err).toBe(0)
      expect(JSON.parse(ran.out)).toMatchObject({
        item: { meetings: 2, failed: 1, warnings: [{ external_id: "externalCall.1" }] },
        meta: { complete: false, issues: [{ code: "provider_error", source: "bitrix24" }] },
      })
    } finally {
      rmSync(folder, { force: true })
    }
  })

  it("never follows a link into a private network, and saves the call without it", async () => {
    expect((await b24(["work", "config", "set", "download_recordings", "true"])).code).toBe(0)
    const elsewhere = row(1, { CALL_RECORD_URL: "https://10.0.0.5/rec.mp3?token=faketoken0" })
    const ran = await b24(["work", "meetings", "sync", "--json"], { portal: portalWith([elsewhere]) })
    expect(ran.code, ran.err).toBe(0)
    expect(ran.err).toContain("private network")
    expect(ran.err).not.toContain("faketoken0")
    const listed = (await b24(["work", "meetings", "list", "--json"])).json() as { items: unknown[] }
    expect(listed.items).toHaveLength(1)
  })
})

describe("a recording cut off mid-download", () => {
  it("is reported, and its call and the later ones are saved", async () => {
    expect((await b24(["work", "config", "set", "download_recordings", "true"])).code).toBe(0)
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK, RECORD_FILE_ID: 42 }), row(2)])
    const cut = {
      fetch: async (url: string, init: RequestInit) =>
        url.includes("download.json")
          ? new Response(
              new ReadableStream({
                start: (body) => {
                  body.enqueue(new Uint8Array([1]))
                  body.error(new TypeError("terminated"))
                },
              }),
            )
          : portal.fetch(url, init),
    }
    const ran = await b24(["work", "meetings", "sync", "--json"], { portal: cut })
    expect(ran.code, ran.err).toBe(0)
    expect(ran.err).toContain("could not reach Bitrix24")
    const listed = (await b24(["work", "meetings", "list", "--json"])).json() as { items: unknown[] }
    expect(listed.items).toHaveLength(2)
  })
})

describe("meetings sync --meeting copies the one call the owner names", () => {
  const audio: Reply = { text: AUDIO, headers: { "content-type": "audio/mpeg" } }

  it("whoever took it, with its people and its recording", async () => {
    expect((await b24(["work", "config", "set", "download_recordings", "true"])).code).toBe(0)
    const portal = portalWith([row(1), row(3, { PORTAL_USER_ID: "9", CALL_RECORD_URL: LINK, RECORD_FILE_ID: 42 })], {
      "download.json": audio,
    })
    const ran = await b24(["work", "meetings", "sync", "--meeting", "externalCall.3", "--json"], { portal })
    expect(ran.code, ran.err).toBe(0)
    expect(ran.json()).toMatchObject({ item: { meetings: 1, participants: 2 } })
    expect(statistic(portal).map(({ body }) => body.FILTER)).toEqual([{ CALL_ID: "externalCall.3" }])
    const folder = join(process.env.WCB24_STATE_DIR as string, "recordings", "work")
    expect(readdirSync(folder)).toEqual(["externalCall.3.mp3"])
    const shown = (await b24(["work", "meetings", "show", "1", "--json"])).json() as {
      item: { provider_id: string; participants: unknown[]; attachments: { local_path: string }[] }
    }
    expect(shown.item).toMatchObject({
      provider_id: "externalCall.3",
      attachments: [expect.objectContaining({ local_path: join(folder, "externalCall.3.mp3") })],
    })
    expect(shown.item.participants).toHaveLength(2)
    expect(readFileSync(process.env.MESSAGING_STORE as string).includes("faketoken0")).toBe(false)
  })

  it("is only read by meetings show, which stores nothing", async () => {
    const portal = portalWith([row(3, { PORTAL_USER_ID: "9" })])
    const shown = await b24(["work", "meetings", "show", "externalCall.3", "--json"], { portal })
    expect(shown.code, shown.err).toBe(0)
    expect(shown.json()).toMatchObject({
      item: { provider_id: "externalCall.3", found_in: "server" },
      next: [{ command: "meetings sync", args: { meeting: "externalCall.3" } }],
    })
    expect(((await b24(["work", "meetings", "list", "--json"])).json() as { items: unknown[] }).items).toEqual([])
  })

  it("says the portal has no call by that id, and stores nothing", async () => {
    const portal = portalWith([row(1)])
    const ran = await b24(["work", "meetings", "sync", "--meeting", "externalCall.404", "--json"], { portal })
    expect(ran.code).not.toBe(0)
    expect(ran.err).toContain("not_found")
    expect(((await b24(["work", "meetings", "list", "--json"])).json() as { items: unknown[] }).items).toEqual([])
  })
})

describe("people", () => {
  it("joins the employee to the CRM user and the caller's mobile to the contact with that number", async () => {
    const portal = portalWith([row(1, { PHONE_NUMBER: "+79000000001" })])
    const contact = portal.put("contact", {
      name: "Olga",
      lastName: "Example",
      assignedById: 7,
      phone: [{ valueTypeId: "MOBILE", value: "8 (900) 000-00-01" }],
    })
    expect((await b24(["work", "sync", "--json"], { portal })).code).toBe(0)
    expect((await b24(["work", "meetings", "sync", "--json"], { portal })).code).toBe(0)
    // A CRM sync after the calls keeps what the calls joined.
    expect((await b24(["work", "sync", "--rescan", "--json"], { portal })).code).toBe(0)
    const store = await openB24Store(process.env)
    try {
      const personOf = (id: string) => store.people.personOf({ provider: "bitrix24", id })
      const caller = await personOf("phone:+79000000001")
      const olga = await personOf(`${HOST}/contact/${contact}`)
      expect(olga?.name).toBe("Olga Example")
      expect(caller?.uid).toBe(olga?.uid)
      // User 7 is the webhook's own user, so the sync links them to the owner (owner-link).
      const user = await personOf(`${HOST}/user/7`)
      expect(user?.uid).toBe((await store.people.owner())?.uid)
      const listed = (await b24(["work", "meetings", "list", "--json"])).json() as {
        items: { call: { manager: { name: string; person: string } } }[]
      }
      expect(listed.items[0]?.call.manager).toEqual({ name: "Example Owner", person: `person:${user?.uid}` })
    } finally {
      await store.close()
    }
  })

  it("joins a caller with no contact to the leads they left from that mobile, under the lead's name", async () => {
    const portal = portalWith([row(1, { PHONE_NUMBER: "+79000000002", CRM_ENTITY_TYPE: "LEAD", CRM_ENTITY_ID: "1" })])
    const lead = { assignedById: 7, name: "Pavel", lastName: "Example", stageId: "NEW" }
    const first = portal.put("lead", {
      ...lead,
      title: "Call back",
      phone: [{ valueTypeId: "MOBILE", value: "8 900 000-00-02" }],
    })
    const again = portal.put("lead", {
      ...lead,
      title: "Asks again",
      phone: [{ valueTypeId: "WORK", value: "+79000000002" }],
    })
    expect((await b24(["work", "meetings", "sync", "--json"], { portal })).code).toBe(0)
    expect((await b24(["work", "sync", "--json"], { portal })).code).toBe(0)
    const store = await openB24Store(process.env)
    try {
      const personOf = (id: string) => store.people.personOf({ provider: "bitrix24", id })
      const caller = await personOf("phone:+79000000002")
      expect(caller?.name).toBe("Pavel Example")
      expect((await personOf(`${HOST}/lead/${first}`))?.uid).toBe(caller?.uid)
      expect((await personOf(`${HOST}/lead/${again}`))?.uid).toBe(caller?.uid)
    } finally {
      await store.close()
    }
  })
})

/** Pages of 50, as apidocs voximplant-statistic-get gives them. */
const searched =
  (rows: Record<string, unknown>[]) =>
  (call: PortalCall): Reply => {
    const filter = (call.body.FILTER ?? {}) as Record<string, unknown>
    const fits = (one: Record<string, unknown>) =>
      (filter["<ID"] === undefined || Number(one.ID) < Number(filter["<ID"])) &&
      (filter.PORTAL_USER_ID === undefined || String(one.PORTAL_USER_ID) === String(filter.PORTAL_USER_ID)) &&
      (filter[">=CALL_DURATION"] === undefined || Number(one.CALL_DURATION) >= Number(filter[">=CALL_DURATION"])) &&
      (filter[">=CALL_START_DATE"] === undefined ||
        Date.parse(String(one.CALL_START_DATE)) >= Date.parse(String(filter[">=CALL_START_DATE"])))
    return ok(
      rows
        .filter(fits)
        .sort((a, b) => Number(b.ID) - Number(a.ID))
        .slice(0, 50),
    )
  }

describe("meetings list --backend server searches the portal's calls", () => {
  const rows = [
    row(1, { CALL_START_DATE: "2026-11-02T10:00:00+03:00" }),
    row(2, { PORTAL_USER_ID: "10365", CALL_DURATION: "15" }),
    row(3, { PORTAL_USER_ID: "10365", CALL_DURATION: "40" }),
    row(4, { PORTAL_USER_ID: "10365", CALL_DURATION: "300", CALL_START_DATE: "2026-11-21T09:00:00+03:00" }),
  ]
  const search = (query: string, more: string[] = ["--json"]) => {
    const portal = seededCrm({ "voximplant.statistic.get": searched(rows) })
    return { portal, ran: b24(["work", "meetings", "list", "--backend", "server", query, ...more], { portal }) }
  }

  it("sends the date and length to the portal, newest first, and lists each call's CALL_ID unstored", async () => {
    const { portal, ran } = search("started_at>=2026-11-05 duration_ms>20000")
    const answer = await ran
    expect(answer.code, answer.err).toBe(0)
    const listed = answer.json() as { items: { provider_id: string; found_in: string; id: string | null }[] }
    expect(listed.items.map(({ provider_id, found_in, id }) => [provider_id, found_in, id])).toEqual([
      ["externalCall.4", "server", null],
      ["externalCall.3", "server", null],
    ])
    const sent = statistic(portal).map(({ body }) => body)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      FILTER: { ">=CALL_START_DATE": expect.stringMatching(/^2026-11-0[45]T/), ">=CALL_DURATION": 20 },
      SORT: "ID",
      ORDER: "DESC",
    })
    const store = await openB24Store(process.env)
    expect(await store.meetings.meetings({ accountId: 1 })).toEqual([])
    await store.close()
  })

  it("finds one employee's calls by manager:, the portal filtering them by PORTAL_USER_ID", async () => {
    const { portal, ran } = search("manager:10365 started_at>=2026-11-01")
    const answer = await ran
    expect(answer.code, answer.err).toBe(0)
    const listed = answer.json() as { items: { provider_id: string }[] }
    expect(listed.items.map(({ provider_id }) => provider_id)).toEqual([
      "externalCall.4",
      "externalCall.3",
      "externalCall.2",
    ])
    expect(statistic(portal)[0]?.body.FILTER).toMatchObject({ PORTAL_USER_ID: 10365 })
  })

  it("reads the next page below the last id only after a full page", async () => {
    const many = Array.from({ length: 60 }, (_, at) => row(at + 1))
    const portal = seededCrm({ "voximplant.statistic.get": searched(many) })
    const answer = await b24(["work", "meetings", "list", "--backend", "server", "--limit", "100", "--json"], {
      portal,
    })
    expect(answer.code, answer.err).toBe(0)
    expect((answer.json() as { items: unknown[] }).items).toHaveLength(60)
    expect(statistic(portal).map(({ body }) => (body.FILTER as Record<string, unknown>)["<ID"])).toEqual([
      undefined,
      11,
    ])
  })

  it("shows the CALL_ID that meetings sync --meeting takes in its text output too", async () => {
    const { ran } = search("duration_ms>=300000", [])
    const answer = await ran
    expect(answer.code, answer.err).toBe(0)
    expect(answer.out).toContain("externalCall.4")
  })

  it("needs no api permission: denying the raw method leaves the search working", async () => {
    expect((await b24(["work", "config", "set", "permissions.api.voximplant.statistic.get", "deny"])).code).toBe(0)
    const answer = await search("duration_ms>=300000").ran
    expect(answer.code, answer.err).toBe(0)
    expect((answer.json() as { items: unknown[] }).items).toHaveLength(1)
  })

  it("is named by the sync's warning when no call of the signed-in user was found", async () => {
    const ran = await b24(["work", "meetings", "sync", "--json"], {
      portal: portalWith([row(1, { PORTAL_USER_ID: "9" })]),
    })
    const [warning] = (ran.json() as { item: { warnings: { message: string }[] } }).item.warnings
    expect(warning?.message).toContain("b24 work meetings list --backend server 'manager:<their user id>")
  })
})

describe("permissions", () => {
  it("leave api call of the call history denied: its answer holds recording links with tokens", async () => {
    const ran = await b24(["work", "api", "call", "voximplant.statistic.get", "--json"], {
      portal: portalWith([row(1)]),
    })
    expect(ran.code).toBe(5)
    expect(ran.err).toContain("api.voximplant")
  })

  it("stop the calls sync with meetings.sync deny", async () => {
    expect((await b24(["work", "config", "set", "permissions.meetings.sync", "deny"])).code).toBe(0)
    const portal = portalWith([row(1)])
    expect((await b24(["work", "meetings", "sync", "--json"], { portal })).code).toBe(5)
    expect(statistic(portal)).toHaveLength(0)
  })

  it("hold sync's own calls step to the MCP server's --permission, so meetings=deny copies no call", async () => {
    const portal = portalWith([row(1)])
    const serve = (...levels: string[]) =>
      mcpOverStdio((streams) =>
        run(["work", "mcp", "serve", ...levels], {
          tty: false,
          keyring: signedIn(),
          fetch: portal.fetch,
          sleep: async () => {},
          ...streams,
        } as Parameters<typeof run>[1]),
      )
    const denied = await serve("--permission", "meetings=deny")
    try {
      const synced = await denied.call("b24_read", { command: "sync" })
      expect(synced.isError, JSON.stringify(synced.body)).toBe(false)
    } finally {
      expect(await denied.close()).toBe(0)
    }
    expect(statistic(portal)).toHaveLength(0)
    const allowed = await serve()
    try {
      expect((await allowed.call("b24_read", { command: "sync" })).isError).toBe(false)
    } finally {
      expect(await allowed.close()).toBe(0)
    }
    expect(statistic(portal).length).toBeGreaterThan(0)
  })

  it("under readonly agree in the terminal and over MCP: a local change runs through b24_read, a portal change is refused", async () => {
    for (const key of ["meetings", "deals"])
      expect((await b24(["work", "config", "set", `permissions.${key}`, "readonly"])).code).toBe(0)
    const portal = portalWith([row(1)])
    const synced = await b24(["work", "meetings", "sync", "--json"], { portal })
    expect(synced.code, synced.err).toBe(0)
    const repaired = await b24(["work", "meetings", "repair", "--yes", "--json"], { portal })
    expect(repaired.code, repaired.err).toBe(0)
    const moved = await b24(["work", "deals", "move", "deal:1", "WON", "--json"], { portal })
    expect(moved.code).toBe(5)
    const before = portal.calls.length
    const mcp = await mcpOverStdio((streams) =>
      run(["work", "mcp", "serve"], {
        tty: false,
        keyring: signedIn(),
        fetch: portal.fetch,
        sleep: async () => {},
        ...streams,
      } as Parameters<typeof run>[1]),
    )
    try {
      const read = await mcp.call("b24_read", { command: "meetings repair", arguments: { yes: true } })
      expect(read.isError, JSON.stringify(read.body)).toBe(false)
      const write = await mcp.call("b24_write", { command: "meetings repair", arguments: { yes: true } })
      expect(JSON.stringify(write.body)).toContain("b24_read")
      const move = await mcp.call("b24_write", { command: "deals move", arguments: { deal: "deal:1", stage: "WON" } })
      expect(move.isError).toBe(true)
      expect(JSON.stringify(move.body)).toContain("permission_error")
    } finally {
      expect(await mcp.close()).toBe(0)
    }
    expect(
      portal.calls.slice(before).filter(({ method }) => method.startsWith("crm.") && /update|move/.test(method)),
    ).toEqual([])
  })
})

describe("meetings transcribe", () => {
  const pcm = { samples: new Float32Array(16_000 * 3), rate: 16_000 }
  const speech = {
    findModel: () => ({ id: "gigaam-v3" }),
    isInstalled: () => true,
    modelsDirectory: () => "",
    localSpeechRecognitionModel: () => ({ engine: "fake", model: "gigaam-v3", version: "1" }),
    decodeChannels: async () => ({ channels: [pcm], mixed: false }),
    mixDown: () => pcm,
    recognizeLocalPieces: async () => [{ start: 0.2, end: 1.5, text: "Добрый день, это Ольга" }],
  }
  const transcribe = async (portal: ReturnType<typeof portalWith>, more: string[] = [], engine: object = speech) => {
    const { run } = await import("../program.js")
    const out: string[] = []
    const err: string[] = []
    const code = await run(["work", "meetings", "transcribe", ...more, "--json"], {
      streams: { data: (text: string) => out.push(text), diagnostic: (text: string) => err.push(text) },
      tty: false,
      keyring: (await import("../testing/harness.js")).signedIn(),
      fetch: portal.fetch,
      sleep: async () => {},
      speech: engine,
    } as never)
    return { code, out: out.join(""), err: err.join("") }
  }

  it("downloads the recording from a fresh link, recognizes it here, and keeps no file unless asked", async () => {
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const ran = await transcribe(portal)
    expect(ran.code, ran.err).toBe(0)
    expect(JSON.parse(ran.out).item).toMatchObject({ transcribed: 1, failed: [] })
    expect(statistic(portal).at(-1)?.body).toEqual({ FILTER: { CALL_ID: "externalCall.1" } })
    const transcript = await b24(["work", "meetings", "transcript", "1", "--json"], { portal })
    expect(transcript.out).toContain("Добрый день, это Ольга")
    expect(readdirSync(process.env.WCB24_STATE_DIR as string)).not.toContain("recordings")
  })

  it("lists a call with no recording on the portal as failed, named by its ref, and goes on", async () => {
    const portal = portalWith([row(1)])
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const ran = await transcribe(portal)
    expect(JSON.parse(ran.out).item).toMatchObject({
      transcribed: 0,
      audio_ms: 0,
      failed: [
        {
          meeting: 1,
          ref: expect.stringMatching(/^meeting:/),
          reason: "recording.missing",
          engine: "the local model gigaam-v3",
          fix: null,
        },
      ],
    })
  })

  it("follows WireCat's shared speech setting: a service it chose hears the call, and a refused key names wcat", async () => {
    const shared = join(dirname(process.env.MESSAGING_STORE as string), "config.json")
    writeFileSync(shared, JSON.stringify({ speech: { engine: "openai" } }))
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK }), row(2, { CALL_RECORD_URL: LINK })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const cloud = (recognize: () => Promise<{ start: number; end: number; text: string }[]>) => ({
      ...speech,
      existsSync: () => true,
      cloudSpeech: () => ({
        baseUrl: "https://api.openai.com/v1",
        leavesComputer: true,
        keyCommand: "wcat models ai keys set https://api.openai.com",
        recognition: { engine: "openai", model: "gpt-transcribe" },
        recognize,
      }),
    })
    const { CliError } = await import("@wirecat/cli-base")
    const refused = await transcribe(
      portal,
      [],
      cloud(async () => {
        throw new CliError("authentication_error", "refused", { reason: "auth.failed" })
      }),
    )
    expect(JSON.parse(refused.out).item).toMatchObject({
      stopped: true,
      failed: [{ engine: "api.openai.com (gpt-transcribe)", fix: "wcat models ai keys set https://api.openai.com" }],
    })

    const heard = await transcribe(
      portal,
      [],
      cloud(async () => [{ start: 0, end: 1, text: "Алло, это сервис" }]),
    )
    expect(JSON.parse(heard.out).item).toMatchObject({ transcribed: 2, failed: [] })
    rmSync(shared)
  })

  it("under --offline downloads nothing: a call whose recording is only on the portal fails, named by its ref", async () => {
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const before = portal.calls.length
    const ran = await transcribe(portal, ["--offline"])
    expect(JSON.parse(ran.out).item).toMatchObject({
      transcribed: 0,
      failed: [{ meeting: 1, reason: "offline.refused" }],
    })
    expect(portal.calls).toHaveLength(before)
  })

  it("under --offline refuses the service the shared speech setting chose, before any call is heard", async () => {
    const shared = join(dirname(process.env.MESSAGING_STORE as string), "config.json")
    writeFileSync(shared, JSON.stringify({ speech: { engine: "openai" } }))
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const heard: unknown[] = []
    const ran = await transcribe(portal, ["--offline"], {
      ...speech,
      existsSync: () => true,
      cloudSpeech: () => ({
        baseUrl: "https://api.openai.com/v1",
        leavesComputer: true,
        keyCommand: "wcat models ai keys set https://api.openai.com",
        recognition: { engine: "openai", model: "gpt-transcribe" },
        recognize: async (pcm: unknown) => {
          heard.push(pcm)
          return []
        },
      }),
    } as never)
    rmSync(shared)
    expect(ran.code).not.toBe(0)
    expect(JSON.parse(ran.err)).toMatchObject({ error: { reason: "offline.refused" } })
    expect(ran.err).toContain("wcat models speech set local")
    expect(heard).toEqual([])
  })

  it("a speech model gone from this computer stops the run and names the download", async () => {
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK }), row(2, { CALL_RECORD_URL: LINK })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const { CliError } = await import("@wirecat/cli-base")
    const gone = {
      ...speech,
      recognizeLocalPieces: async () => {
        throw new CliError("not_found", "model files missing", { reason: "model.not-downloaded" })
      },
    }
    const ran = await transcribe(portal, [], gone)
    const item = JSON.parse(ran.out).item
    expect(item).toMatchObject({ transcribed: 0, stopped: true, remaining: 1 })
    expect(item.failed).toEqual([
      expect.objectContaining({ reason: "model.not-downloaded", fix: "b24 models download gigaam-v3" }),
    ])
  })

  it("downloads a recording the telephony provider keeps on its own public host", async () => {
    // A literal public address, so the test resolves no name.
    const provider = "https://93.184.216.10/records/a1b2/rec.mp3"
    const portal = portalWith([row(1, { CALL_RECORD_URL: provider })], {
      "rec.mp3": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const ran = await transcribe(portal)
    expect(JSON.parse(ran.out).item).toMatchObject({ transcribed: 1, failed: [] })
    expect(portal.calls.filter(({ method }) => method === "rec.mp3").map(({ url }) => url)).toEqual([provider])
  })

  it("spends --max-meetings only on calls with a recording", async () => {
    const portal = portalWith(
      [
        row(1, { CALL_RECORD_URL: LINK }),
        row(2, { CALL_START_DATE: "2026-11-11T10:00:00+03:00" }),
        row(3, { CALL_START_DATE: "2026-11-12T10:00:00+03:00" }),
      ],
      { "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } } },
    )
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const ran = await transcribe(portal, ["--max-meetings", "1"])
    expect(JSON.parse(ran.out).item).toMatchObject({
      transcribed: 1,
      failed: [{ reason: "recording.missing" }, { reason: "recording.missing" }],
      remaining: 0,
    })
  })

  it("keeps the recording with download_recordings, and reads the kept file the next time", async () => {
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/wav; codec=pcm" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    expect((await b24(["work", "config", "set", "download_recordings", "true"])).code).toBe(0)
    expect((await transcribe(portal)).code).toBe(0)
    const shown = (await b24(["work", "meetings", "show", "1", "--json"])).json() as {
      item: { attachments: { local_path: string }[] }
    }
    expect(shown.item.attachments[0]?.local_path).toMatch(/externalCall\.1\.wav$/)
    const folder = join(process.env.WCB24_STATE_DIR as string, "recordings", "work")
    expect(readdirSync(folder)).toEqual(["externalCall.1.wav"])
    const downloads = portal.calls.filter(({ method }) => method === "download.json").length
    const again = await transcribe(portal, ["--replace"])
    expect(JSON.parse(again.out).item).toMatchObject({ transcribed: 1 })
    expect(portal.calls.filter(({ method }) => method === "download.json")).toHaveLength(downloads)
  })

  it("names the first stereo channel the employee and the second the client, whoever speaks first", async () => {
    const speakers = async (callType: string) => {
      rmSync(process.env.WCB24_CONFIG_DIR as string, { recursive: true, force: true })
      const portal = portalWith([row(1, { CALL_RECORD_URL: LINK, CALL_TYPE: callType })], {
        "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
      })
      await b24(["work", "meetings", "sync", "--rescan", "--json"], { portal })
      // The client speaks first on both directions, so the order of speaking cannot be what names the channels.
      const heard = [
        [{ start: 1.8, end: 3, text: "Здравствуйте, я по объявлению" }],
        [{ start: 0.2, end: 1.5, text: "Добрый день, компания Пример" }],
      ]
      let next = 0
      const stereo = {
        ...speech,
        decodeChannels: async () => ({ channels: [pcm, pcm], mixed: false }),
        recognizeLocalPieces: async () => heard[next++ % 2] ?? [],
      }
      expect((await transcribe(portal, ["--replace"], stereo)).code).toBe(0)
      const transcript = (await b24(["work", "meetings", "transcript", "1", "--json"])).json() as {
        items: { lines: { speaker: string }[] }[]
      }
      return transcript.items[0]?.lines.map(({ speaker }) => speaker)
    }
    expect(await speakers("2")).toEqual(["Client", "Manager (Example Owner)"])
    expect(await speakers("1")).toEqual(["Client", "Manager (Example Owner)"])
    expect(await speakers("5")).toEqual(["Channel 2", "Channel 1"])
  })

  describe("speakers of a stereo call, by the shapes real recordings take", () => {
    const outgoing = { direction: "out" as const, manager: "Anna" }
    const speakers = async (
      channels: { start: number; end: number; text: string }[][],
      sides: Parameters<typeof import("./transcribe.js").dialogue>[2] = outgoing,
    ) => {
      const { dialogue } = await import("./transcribe.js")
      return dialogue(channels, 60_000, sides).map(({ speaker, text }) => `${speaker}: ${text}`)
    }

    it("an outgoing call the client picks up in silence: the employee speaks first", async () => {
      const said = await speakers([
        [
          { start: 4.7, end: 6.2, text: "Алло, Пётр, это Анна" },
          { start: 7.6, end: 9, text: "Пара вопросов" },
        ],
        [{ start: 6.4, end: 6.8, text: "Угу" }],
      ])
      expect(said).toEqual(["Manager (Anna): Алло, Пётр, это Анна", "Client: Угу", "Manager (Anna): Пара вопросов"])
    })

    it("an outgoing call to a company whose voice menu speaks first, the employee's word heard under it", async () => {
      const said = await speakers([
        [
          { start: 0.27, end: 3.2, text: "Когда ждать" },
          { start: 15.9, end: 21, text: "Здравствуйте, я по объекту" },
        ],
        [
          { start: 0.37, end: 2.8, text: "Разговор может быть записан" },
          { start: 12.5, end: 13.8, text: "Компания Пример" },
        ],
      ])
      expect(said).toEqual([
        "Manager (Anna): Когда ждать",
        "Client: Разговор может быть записан",
        "Client: Компания Пример",
        "Manager (Anna): Здравствуйте, я по объекту",
      ])
    })

    it("an outgoing call whose voice menu plays long before anyone answers", async () => {
      const said = await speakers([
        [{ start: 26.3, end: 26.7, text: "Алло" }],
        [
          { start: 0.34, end: 1.9, text: "Разговор может быть записан" },
          { start: 25.9, end: 29.3, text: "Здравствуйте" },
        ],
      ])
      expect(said).toEqual(["Client: Разговор может быть записан", "Client: Здравствуйте", "Manager (Anna): Алло"])
    })

    it("an incoming call recorded from mid-conversation: the client is talking when it starts", async () => {
      const said = await speakers(
        [[{ start: 17.8, end: 19, text: "Да, понял" }], [{ start: 2.7, end: 4, text: "и еще по договору" }]],
        { direction: "in", manager: "Anna" },
      )
      expect(said).toEqual(["Client: и еще по договору", "Manager (Anna): Да, понял"])
    })

    it("a call where only one side was heard", async () => {
      expect(await speakers([[], [{ start: 0.2, end: 1, text: "Алло" }]])).toEqual(["Client: Алло"])
    })

    it("keeps channel numbers on a callback or an informational call, and no name on one channel", async () => {
      const heard = [[{ start: 0.2, end: 1, text: "Алло" }], [{ start: 1.2, end: 2, text: "Да" }]]
      expect(await speakers(heard, { direction: null, manager: "Anna" })).toEqual(["Channel 1: Алло", "Channel 2: Да"])
      expect(await speakers(heard.slice(0, 1))).toEqual(["null: Алло"])
    })

    it("names the employee Manager when the portal gave no name", async () => {
      const heard = [[{ start: 0.2, end: 1, text: "Алло" }], [{ start: 1.2, end: 2, text: "Да" }]]
      expect(await speakers(heard, { direction: "in", manager: null })).toEqual(["Manager: Алло", "Client: Да"])
    })
  })

  it("a run that hears what an earlier run heard makes that earlier transcript live again", async () => {
    const portal = portalWith([row(1, { CALL_RECORD_URL: LINK, CALL_TYPE: "2" })], {
      "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } },
    })
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const midConversation = [
      [{ start: 17.8, end: 19, text: "Да, понял" }],
      [{ start: 2.7, end: 4, text: "и еще по договору" }],
    ]
    const greeting = [
      [{ start: 1.8, end: 3, text: "Здравствуйте, я по объявлению" }],
      [{ start: 0.2, end: 1.5, text: "Добрый день, компания Пример" }],
    ]
    const long = { samples: new Float32Array(16_000 * 20), rate: 16_000 }
    const speakers = async (heard: typeof greeting) => {
      let next = 0
      const stereo = {
        ...speech,
        decodeChannels: async () => ({ channels: [long, long], mixed: false }),
        recognizeLocalPieces: async () => heard[next++ % 2] ?? [],
      }
      expect((await transcribe(portal, ["--replace"], stereo)).code).toBe(0)
      const transcript = (await b24(["work", "meetings", "transcript", "1", "--json"])).json() as {
        items: { lines: { text: string }[] }[]
      }
      return transcript.items[0]?.lines.map(({ text }) => text)
    }
    expect(await speakers(midConversation)).toEqual(["и еще по договору", "Да, понял"])
    expect(await speakers(greeting)).toEqual(["Добрый день, компания Пример", "Здравствуйте, я по объявлению"])
    expect(await speakers(midConversation)).toEqual(["и еще по договору", "Да, понял"])
  })

  it("refuses a recording that is not audio, or too large", async () => {
    const portal = portalWith(
      [
        row(1, { CALL_RECORD_URL: LINK }),
        row(2, { CALL_ID: "externalCall.big", CALL_RECORD_URL: LINK }),
        row(3, { CALL_ID: "externalCall.cut", CALL_RECORD_URL: LINK }),
        row(4, { CALL_ID: "", CALL_RECORD_URL: LINK }),
      ],
      {
        "download.json": [
          { text: "<html>", headers: { "content-type": "text/html" } },
          { text: AUDIO, headers: { "content-type": "audio/mpeg", "content-length": String(65 * 1024 * 1024) } },
          new Error("socket hang up"),
        ],
      },
    )
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const report = JSON.parse((await transcribe(portal)).out).item as { failed: { reason: string }[] }
    expect(report.failed.map(({ reason }) => reason).sort()).toEqual([
      "bitrix.download-too-large",
      "network_error",
      "recording.not-audio",
    ])
  })

  it("reads a recording sent with no audio type by the extension in its file name, and refuses one without", async () => {
    const generic = { "content-type": "application/octet-stream;charset=utf-8" }
    const portal = portalWith(
      [
        row(1, { CALL_RECORD_URL: LINK }),
        row(2, { CALL_RECORD_URL: LINK, CALL_START_DATE: "2026-11-11T10:00:00+03:00" }),
      ],
      {
        "download.json": [
          { text: AUDIO, headers: generic },
          { text: AUDIO, headers: { ...generic, "content-disposition": 'attachment; filename="call-1.mp3"' } },
        ],
      },
    )
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const report = JSON.parse((await transcribe(portal)).out).item as { transcribed: number; failed: unknown[] }
    expect(report).toMatchObject({ transcribed: 1, failed: [{ meeting: 2, reason: "recording.not-audio" }] })
  })

  it("lists a call it could not transcribe with the reason, and goes on", async () => {
    const portal = portalWith(
      [
        row(1, { CALL_RECORD_URL: LINK }),
        row(2, { CALL_ID: "externalCall.long", CALL_DURATION: String(2 * 60 * 60), CALL_RECORD_URL: LINK }),
      ],
      { "download.json": { status: 403, text: "denied" } },
    )
    await b24(["work", "meetings", "sync", "--json"], { portal })
    const ran = await transcribe(portal)
    const report = JSON.parse(ran.out).item as { failed: { reason: string; message: string }[] }
    expect(report.failed.map(({ reason }) => reason).sort()).toEqual(["bitrix.download-refused", "recording.too-long"])
    expect(ran.out + ran.err).not.toContain("faketoken0")
  })

  it("answers with the calls it finished when the time limit cuts a call, and names the rest to run", async () => {
    const portal = portalWith(
      [1, 2, 3].map((id) => row(id, { CALL_RECORD_URL: LINK, CALL_START_DATE: `2026-11-1${id}T10:00:00+03:00` })),
      { "download.json": { text: AUDIO, headers: { "content-type": "audio/mpeg" } } },
    )
    await b24(["work", "meetings", "sync", "--json"], { portal })
    let heard = 0
    const slow = {
      ...speech,
      recognizeLocalPieces: (_model: string, _audio: unknown, { signal }: { signal?: AbortSignal } = {}) =>
        heard++ === 0
          ? Promise.resolve([{ start: 0.2, end: 1.5, text: "Добрый день, это Ольга" }])
          : new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
    }
    const ran = await transcribe(portal, ["--replace", "--max-meetings", "5", "--timeout", "9s"], slow)
    expect(ran.code, ran.err).toBe(0)
    const answer = JSON.parse(ran.out)
    expect(answer.item).toMatchObject({ transcribed: 1, stopped: true, remaining: 2 })
    expect(answer.meta.complete).toBe(false)
    const ids = (await b24(["work", "meetings", "list", "--json"], { portal })).out
    const [done, ...left] = (JSON.parse(ids).items as { id: number; started_at: string }[])
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .map(({ id }) => id)
    const transcript = await b24(["work", "meetings", "transcript", String(done), "--json"], { portal })
    expect(transcript.out).toContain("Добрый день, это Ольга")
    expect(answer.next[0]).toMatchObject({
      step: "transcribe.continue",
      line: `b24 work meetings transcribe "${left.map((id) => `id:${id}`).join(" OR ")}" --replace --max-meetings 5 --timeout 9s`,
      why: expect.stringContaining(`meeting ${done}`),
    })
  }, 30_000)

  it("names the step when the speech model is unknown or not downloaded", async () => {
    const portal = portalWith([])
    const unknown = await transcribe(portal, [], { ...speech, findModel: () => undefined as never })
    expect(unknown.err).toContain("no speech model")
    const missing = await transcribe(portal, [], { ...speech, isInstalled: () => false })
    expect(missing.err).toContain("models download")
    const negative = await transcribe(portal, ["--max-meetings", "-1"])
    expect(negative.err).toContain("--max-meetings takes a whole number")
  })
})

describe("meetings people", () => {
  it("finds the people on the stored calls", async () => {
    await b24(["work", "meetings", "sync", "--json"], { portal: portalWith([row(1)]) })
    const ran = await b24(["work", "meetings", "people", "79000000001", "--json"])
    expect(ran.code, ran.err).toBe(0)
    expect(ran.json()).toHaveProperty("items")
    const events = await b24(["work", "events", "list", "--json"])
    expect(events.code, events.err).toBe(0)
  })
})

describe("models", () => {
  it("lists the speech models meetings transcribe can use", async () => {
    const ran = await b24(["models", "list", "--json"])
    expect(ran.code, ran.err).toBe(0)
    expect(ran.out).toContain("gigaam-v3")
  })
})

describe("sync brings the calls too", () => {
  it("copies the calls after the CRM, keeps the CRM's answer the only one, and says how to read bare numbers", async () => {
    const portal = portalWith([row(1, { PHONE_NUMBER: "79000000001" })])
    const ran = await b24(["work", "sync", "--json"], { portal })
    expect(ran.code, ran.err).toBe(0)
    expect(ran.json().item).toMatchObject({ provider: "bitrix24" })
    expect(ran.err).toContain("calls: 1 copied")
    expect(ran.err).toContain("config set phone_region ru")
    expect(statistic(portal).length).toBeGreaterThan(0)
    const listed = (await b24(["work", "meetings", "list", "--json"])).json() as { items: unknown[] }
    expect(listed.items).toHaveLength(1)
  })

  it("keeps the CRM sync when the calls fail, with a note, and skips them with sync_calls off", async () => {
    const refused = portalWith([], {
      "voximplant.statistic.get": {
        status: 401,
        body: { error: "insufficient_scope", error_description: "The request requires higher privileges" },
      },
    })
    const ran = await b24(["work", "sync", "--json"], { portal: refused })
    expect(ran.code, ran.err).toBe(0)
    expect(ran.err).toContain("calls not copied")
    expect(ran.err).not.toContain("meetings sync failed")
    expect(ran.err).toContain("config set sync_calls false")
    expect((await b24(["work", "config", "set", "sync_calls", "false"])).code).toBe(0)
    const off = portalWith([row(1)])
    expect((await b24(["work", "sync", "--json"], { portal: off })).code).toBe(0)
    expect(statistic(off)).toHaveLength(0)
  })

  it("leaves the calls alone on a dry run", async () => {
    const portal = portalWith([row(1)])
    expect((await b24(["work", "sync", "--dry-run", "--json"], { portal })).code).toBe(0)
    expect(statistic(portal)).toHaveLength(0)
  })
})
