import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { seededCrm } from "../testing/fake-crm.js"
import { ok } from "../testing/fake-portal.js"
import { b24, synced } from "../testing/harness.js"

type Item = Record<string, unknown>
const item = (ran: Awaited<ReturnType<typeof b24>>) => (ran.json() as { item: Item }).item
const error = (ran: Awaited<ReturnType<typeof b24>>) => (ran.json() as { error: Item }).error

const DEAL = 102
const CONTACT = 101
const TEXT = "Example: asked for a discount"
const ACTIVITIES = "crm.bitrix24:example.bitrix24.test.activities"

const comment = (subjects: string[], ...more: string[]) => [
  "work",
  "activities",
  "create",
  "comment",
  ...subjects.flatMap((one) => ["--subject", one]),
  "--text",
  TEXT,
  ...more,
  "--json",
]

const denying = async (key: string, body: () => Promise<void>) => {
  const dir = process.env.WCB24_CONFIG_DIR ?? ""
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "config.json"), JSON.stringify({ profiles: { work: { permissions: { [key]: "deny" } } } }))
  try {
    await body()
  } finally {
    rmSync(join(dir, "config.json"))
  }
}

const sent = (portal: ReturnType<typeof seededCrm>, method: string) =>
  portal.calls.filter((one) => one.method === method)

describe("activities create comment", () => {
  it("adds a timeline comment to a deal and answers it as the portal holds it", async () => {
    const { portal, ref } = await synced()
    const ran = await b24(comment([ref("deals", DEAL)]), { portal })
    expect(ran.code).toBe(0)
    expect(item(ran).activity).toMatchObject({
      external_id: "comment:901",
      kind: "comment",
      body: TEXT,
      done: true,
      on: [{ kind: "deal", external_id: String(DEAL) }],
    })
    expect(sent(portal, "crm.timeline.comment.add").map((one) => one.body)).toEqual([
      { fields: { ENTITY_ID: DEAL, ENTITY_TYPE: "deal", COMMENT: TEXT } },
    ])
    expect(sent(portal, "crm.timeline.bindings.bind")).toHaveLength(0)
  })

  it("takes the comment's text on stdin with --text-file -, as a recording rule sends it", async () => {
    const { portal, ref } = await synced()
    const argv = ["work", "activities", "create", "comment", "--subject", ref("deals", DEAL), "--text-file", "-"]
    const ran = await b24([...argv, "--json"], { portal, stdin: `${TEXT}\nsecond line` })
    expect(ran.code).toBe(0)
    expect(sent(portal, "crm.timeline.comment.add").map((one) => one.body)).toEqual([
      { fields: { ENTITY_ID: DEAL, ENTITY_TYPE: "deal", COMMENT: `${TEXT}\nsecond line` } },
    ])
  })

  it("makes one comment on the deal and binds it to the contact, whichever --subject comes first", async () => {
    const { portal, ref } = await synced()
    const ran = await b24(comment([`person:crm:${CONTACT}`, ref("deals", DEAL)]), { portal })
    expect(ran.code).toBe(0)
    expect(sent(portal, "crm.timeline.comment.add")[0]?.body).toMatchObject({
      fields: { ENTITY_ID: DEAL, ENTITY_TYPE: "deal" },
    })
    expect(sent(portal, "crm.timeline.bindings.bind").map((one) => one.body)).toEqual([
      { fields: { OWNER_ID: 901, ENTITY_ID: CONTACT, ENTITY_TYPE: "contact" } },
    ])
    expect(portal.comments()).toHaveLength(1)
    expect(item(ran).activity).toMatchObject({
      on: [
        { kind: "deal", external_id: String(DEAL) },
        { kind: "person", external_id: String(CONTACT) },
      ],
    })
  })

  it("stores the comment under the id a later sync reads it by, so the copy holds it once", async () => {
    const { portal, ref } = await synced()
    expect((await b24(["config", "set", ACTIVITIES, "on"], { portal })).code).toBe(0)
    const ran = await b24(comment([ref("deals", DEAL)]), { portal })
    expect(ran.code).toBe(0)
    expect(item(ran).stored).toBe(true)
    expect((await b24(["work", "sync", "--json"], { portal })).code).toBe(0)
    const shown = item(await b24(["work", "deals", "show", ref("deals", DEAL), "--json"], { portal }))
    const comments = (shown.activities as Item[]).filter((one) => one.kind === "comment")
    expect(comments.map((one) => one.body)).toEqual([TEXT])
  })

  it("refuses --title, --due, --owner and a contact id that is not a number before anything is sent", async () => {
    const { portal, ref } = await synced()
    const titled = await b24(comment([ref("deals", DEAL)], "--title", "Call"), { portal })
    expect(titled.code).toBe(2)
    expect(error(titled)).toMatchObject({ param: "--title" })
    expect((await b24(comment([ref("deals", DEAL), "person:crm:abc"]), { portal })).code).toBe(2)
    expect(error(await b24(comment([ref("deals", DEAL)], "--due", "2d"), { portal }))).toMatchObject({ param: "--due" })
    expect(error(await b24(comment([ref("deals", DEAL)], "--owner", "7"), { portal }))).toMatchObject({
      param: "--owner",
    })
    expect(portal.writes()).toBe(0)
  })

  it("adds a comment to a contact alone, and refuses a contact Bitrix24 does not have before anything is written", async () => {
    const { portal, ref } = await synced()
    const alone = await b24(comment([`person:crm:${CONTACT}`]), { portal })
    expect(alone.code).toBe(0)
    expect(sent(portal, "crm.timeline.comment.add")[0]?.body).toMatchObject({
      fields: { ENTITY_ID: CONTACT, ENTITY_TYPE: "contact" },
    })
    const before = portal.writes()
    const missing = await b24(comment([ref("deals", DEAL), "person:crm:9999"]), { portal })
    expect(error(missing)).toMatchObject({ code: "not_found" })
    expect(portal.writes()).toBe(before)
  })

  it("adds a comment to a lead the copy does not keep by lead:crm:<id>, read on the portal first", async () => {
    const { portal } = await synced()
    expect((await b24(["config", "set", ACTIVITIES, "on"], { portal })).code).toBe(0)
    const lead = portal.put("lead", { title: "Example lead made after the sync", stageId: "NEW" })
    const ran = await b24(comment([`lead:crm:${lead}`]), { portal })
    expect(ran.code).toBe(0)
    expect(item(ran)).toMatchObject({ stored: false, activity: { on: [{ kind: "lead", external_id: String(lead) }] } })
    expect(sent(portal, "crm.lead.get").at(-1)?.body).toMatchObject({ id: lead })
    expect(sent(portal, "crm.timeline.comment.add").map((one) => one.body)).toEqual([
      { fields: { ENTITY_ID: lead, ENTITY_TYPE: "lead", COMMENT: TEXT } },
    ])
    const before = portal.writes()
    const missing = await b24(comment(["lead:crm:9999"]), { portal })
    expect(error(missing)).toMatchObject({ code: "not_found", message: "Bitrix24 has no lead 9999" })
    const unkept = await b24(comment(["lead:999999"]), { portal })
    expect(error(unkept)).toMatchObject({ code: "not_found", message: expect.stringContaining("lead:crm:<id>") })
    expect(portal.writes()).toBe(before)
  })

  it("a comment made but not read back says so and is journaled as sent", async () => {
    const portal = seededCrm()
    portal.answer("crm.timeline.comment.get", { status: 500, body: { error: "INTERNAL_SERVER_ERROR" } })
    const { ref } = await synced(portal)
    const ran = await b24(comment([ref("deals", DEAL)]), { portal })
    expect(error(ran)).toMatchObject({ code: "invalid_response", details: { sent: true } })
    expect(String(error(ran).message)).toContain("comment 901, but reading it back failed")
    expect(sent(portal, "crm.timeline.comment.add")).toHaveLength(1)
  })

  it("a binding the portal refuses names the comment it made and says not to write it again", async () => {
    const portal = seededCrm()
    portal.answer("crm.timeline.bindings.bind", ok(false))
    const { ref } = await synced(portal)
    const ran = await b24(comment([ref("deals", DEAL), `person:crm:${CONTACT}`]), { portal })
    expect(ran.code).not.toBe(0)
    expect(error(ran)).toMatchObject({ code: "invalid_response", details: { sent: true } })
    expect(String(error(ran).message)).toContain("comment 901, but binding it to contact 101 failed")
    expect(String(error(ran).message)).toContain("do not write it again")
    expect(sent(portal, "crm.timeline.comment.add")).toHaveLength(1)
  })

  it("a comment whose answer is lost is sent once and is outcome_unknown", async () => {
    const { portal, ref } = await synced()
    portal.loseNextAnswer()
    const ran = await b24(comment([ref("deals", DEAL)]), { portal })
    expect(ran.code).toBe(14)
    expect(sent(portal, "crm.timeline.comment.add")).toHaveLength(1)
  })

  it("activities.create: deny stops the command, a raw comment add and a raw bind alike", async () => {
    const { portal, ref } = await synced()
    const raw = ["work", "api", "call", "crm.timeline.comment.add", "--yes", "--body"]
    const body = JSON.stringify({ fields: { ENTITY_ID: DEAL, ENTITY_TYPE: "deal", COMMENT: TEXT } })
    const bind = JSON.stringify({ fields: { OWNER_ID: 1, ENTITY_ID: CONTACT, ENTITY_TYPE: "contact" } })
    await denying("activities.create", async () => {
      expect((await b24(comment([ref("deals", DEAL)]), { portal })).code).toBe(5)
      expect((await b24([...raw, body], { portal })).code).toBe(5)
      expect(
        (await b24(["work", "api", "call", "crm.timeline.bindings.bind", "--yes", "--body", bind], { portal })).code,
      ).toBe(5)
    })
    expect(portal.writes()).toBe(0)
  })
})
