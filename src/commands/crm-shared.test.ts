import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { memoryKeyring } from "@wirecat/cli-base"
import { openStore } from "@wirecat/cli-core"
import { describe, expect, it } from "vitest"
import { seededCrm } from "../testing/fake-crm.js"
import { FAKE_SECRET } from "../testing/fake-portal.js"
import { b24, synced } from "../testing/harness.js"

type Item = Record<string, unknown>
const items = (ran: Awaited<ReturnType<typeof b24>>) => (ran.json() as { items: Item[] }).items
const item = (ran: Awaited<ReturnType<typeof b24>>) => (ran.json() as { item: Item }).item

describe("sync", () => {
  it("copies the portal into the store, in its own recorded run with the portal's requests in it", async () => {
    const portal = seededCrm()
    const ran = await b24(["work", "sync", "--json", "--record"], { portal })
    expect(ran.code).toBe(0)
    expect(item(ran)).toMatchObject({ provider: "bitrix24", account: "example.bitrix24.test", state: "complete" })
    const runId = (ran.json().meta as { run_id: string }).run_id
    expect(runId).toMatch(/-sync-/)
    const shown = await b24(["runs", "show", runId, "--json"])
    expect(shown.code).toBe(0)
    expect(shown.out).toContain("crm.deal.list")
    expect(ran.out + ran.err + shown.out).not.toContain(FAKE_SECRET)
  })

  it("stores the portal's account as work, and keeps the scope the owner set", async () => {
    const portal = seededCrm()
    expect((await b24(["work", "sync", "--json"], { portal })).code).toBe(0)
    const store = await openStore({ path: process.env.MESSAGING_STORE as string })
    const account = { provider: "bitrix24", account: "example.bitrix24.test" }
    try {
      expect((await store.accounts.storedAccount(account)).scope).toBe("work")
      await store.accounts.setScope(account, "personal")
    } finally {
      await store.close()
    }
    expect((await b24(["work", "sync", "--json"], { portal })).code).toBe(0)
    const after = await openStore({ path: process.env.MESSAGING_STORE as string })
    try {
      expect((await after.accounts.storedAccount(account)).scope).toBe("personal")
    } finally {
      await after.close()
    }
  })

  it("refuses --offline and a profile this computer has never seen before any request", async () => {
    const portal = seededCrm()
    expect((await b24(["work", "sync", "--offline"], { portal })).code).toBe(5)
    expect((await b24(["other", "sync"], { portal, keyring: memoryKeyring() })).code).toBe(6)
    expect(portal.calls).toHaveLength(0)
  })

  it("store status says how far each kind is, the own company and the employee among them", async () => {
    await synced()
    const rows = items(await b24(["work", "store", "status", "--json"]))
    expect(rows.map(({ kind, state, stored }) => [kind, state, stored])).toEqual([
      ["organization", "complete", 2],
      ["person", "complete", 2],
      ["deal", "complete", 2],
      ["lead", "complete", 1],
    ])
  })

  it("store apply without --yes only counts, and asks the portal nothing", async () => {
    const { portal } = await synced()
    const before = portal.calls.length
    const ran = await b24(["work", "store", "apply", "--json"])
    expect(ran.code).toBe(0)
    expect(item(ran)).toMatchObject({ applied: false })
    expect(portal.calls).toHaveLength(before)
  })
})

describe("fields list", () => {
  it("lists the portal's fields of each kind as the sync stored them, a contact's included", async () => {
    const { portal } = await synced()
    const before = portal.calls.length
    const people = items(await b24(["work", "--offline", "fields", "list", "people", "--json"], { portal }))
    expect(people).toEqual([
      {
        code: "UF_CRM_CHANNEL",
        label: "Channel",
        type: "enumeration",
        multiple: true,
        filterable: true,
        options: [
          { id: "51", label: "Phone" },
          { id: "52", label: "Fair" },
        ],
        untrusted: ["label", "options.label"],
      },
    ])
    const deals = items(await b24(["work", "--offline", "fields", "list", "deals", "--json"], { portal }))
    expect(deals.map(({ code }) => code)).toEqual(["UF_CRM_SOURCE", "UF_CRM_NOTE", "UF_CRM_TAGS"])
    const second = await b24(["work", "fields", "list", "deals", "--limit", "1", "--page", "2", "--json"], { portal })
    expect(items(second).map(({ code }) => code)).toEqual(["UF_CRM_NOTE"])
    expect(items(await b24(["work", "fields", "list", "deals", "--all", "--json"], { portal }))).toHaveLength(3)
    expect(portal.calls.length).toBe(before)
  })
})

describe("sync and field definitions", () => {
  it("syncs the records, and the definitions without labels, when the webhook may not read the labels", async () => {
    const portal = seededCrm({ "crm.deal.field.list": { status: 403, body: { error: "ACCESS_DENIED" } } })
    expect((await b24(["work", "sync", "--json"], { portal })).code).toBe(0)
    const fields = items(await b24(["work", "--offline", "fields", "list", "deals", "--json"], { portal }))
    expect(fields.map(({ code, label, multiple }) => ({ code, label, multiple }))).toEqual([
      { code: "UF_CRM_SOURCE", label: null, multiple: false },
      { code: "UF_CRM_NOTE", label: null, multiple: false },
      { code: "UF_CRM_TAGS", label: null, multiple: true },
    ])
    expect(items(await b24(["work", "--offline", "deals", "list", "--json"], { portal }))).toHaveLength(2)
  })

  it("fails the sync on any other failure, rather than mark the stored definitions deleted", async () => {
    const { portal } = await synced()
    const failing = seededCrm({ "crm.deal.field.list": { status: 503, body: { error: "INTERNAL_SERVER_ERROR" } } })
    expect((await b24(["work", "sync", "--json"], { portal: failing })).code).not.toBe(0)
    expect(items(await b24(["work", "--offline", "fields", "list", "deals", "--json"], { portal }))).toHaveLength(3)
  })
})

describe("lists read the store, --offline too", () => {
  it("under WCB24_READ_ONLY a read on a new machine answers empty with no sign-in and creates no store", async () => {
    const store = join(mkdtempSync(join(tmpdir(), "new-machine-")), "wirecat.db")
    const env = { WCB24_READ_ONLY: "1", MESSAGING_STORE: store }
    const listed = await b24(["work", "deals", "list", "--json"], { env, keyring: memoryKeyring() })
    expect(items(listed)).toEqual([])
    // No sign-in names no CRM user, so the answer is short and says so, exiting 1 as an incomplete answer does.
    expect(listed.code).toBe(1)
    expect((listed.json() as { meta: { complete: boolean } }).meta.complete).toBe(false)
    expect(listed.err).toContain("names no CRM user")
    expect(existsSync(store)).toBe(false)

    const chosen = ["work", "config", "set", "crm.bitrix24:example.bitrix24.test.unassigned", "7", "--json"]
    expect((await b24(chosen, { env: { MESSAGING_STORE: store } })).code).toBe(0)
    expect((await b24(["work", "sync", "--json"], { env, portal: seededCrm() })).code).toBe(0)
    expect(items(await b24(["work", "deals", "list", "--json"], { env })).length).toBeGreaterThan(0)
  })

  it("a large amount keeps its digits, and one past core's largest is kept with no amount and says why", async () => {
    const portal = seededCrm()
    portal.put("deal", {
      title: "Big",
      categoryId: 0,
      stageId: "PREPARATION",
      opportunity: 98765432109.87,
      currencyId: "RUB",
    })
    portal.put("deal", {
      title: "Huge",
      categoryId: 0,
      stageId: "PREPARATION",
      opportunity: 1e15 + 0.5,
      currencyId: "RUB",
    })
    const sync = await b24(["work", "sync", "--json"], { portal })
    expect(sync.code, sync.err).toBe(0)
    const deals = items(await b24(["work", "--offline", "deals", "list", "--json"], { portal }))
    expect(deals.find((one) => one.title === "Big")).toMatchObject({ amount: "98765432109.87", currency: "RUB" })
    expect(deals.find((one) => one.title === "Huge")).toMatchObject({ amount: null, currency: null })
    expect(JSON.stringify(sync.json())).toContain("crm.amount-unkept")
  })

  it("deals and leads in core's shape: status, pipeline, stage, close date, a decimal amount, assignee, custom values", async () => {
    const { portal } = await synced()
    const before = portal.calls.length
    const deals = items(await b24(["work", "--offline", "deals", "list", "status:open", "--json"], { portal }))
    expect(deals.find((one) => one.external_id === "102")).toMatchObject({
      title: "Example kitchen",
      status: "open",
      pipeline_name: "Example sales",
      stage: "Quote sent",
      amount: "15000.50",
      currency: "EUR",
      close_date: "2026-12-01",
      organization: { name: "Example Ltd" },
      people: [
        { name: "Anna Example", role: "contact" },
        { name: "Example Owner", role: "owner" },
      ],
      assignee: "example.bitrix24.test/user/7",
      provider_metadata: { UF_CRM_SOURCE: { label: "Source", value: "Website", option_id: "41" } },
    })
    const [lead] = items(await b24(["work", "leads", "list", "--json"], { portal }))
    expect(lead).toMatchObject({ pipeline_name: "Leads", stage: "In progress", amount: "300.00" })
    const stages = items(await b24(["work", "stages", "list", "kind:lead", "--json"], { portal }))
    expect(stages.map(({ name, outcome }) => [name, outcome])).toEqual([
      ["Unprocessed", "open"],
      ["In progress", "open"],
      ["Good lead", "won"],
      ["Junk", "lost"],
    ])
    expect(portal.calls.length).toBe(before)
  })
})

describe("writes", () => {
  it("create sends the operation id as the Idempotency-Key and stores the portal's copy", async () => {
    const { portal } = await synced()
    const ran = await b24(
      [
        "work",
        "deals",
        "create",
        "--title",
        "WireCat test deal",
        "--pipeline",
        "Example sales",
        "--amount",
        "1500.50",
        "--currency",
        "EUR",
        "--field",
        "Source=Website",
        "--json",
      ],
      { portal },
    )
    expect(ran.code).toBe(0)
    const answer = item(ran) as { operation_id: string; deal: Item }
    expect(answer.deal).toMatchObject({ title: "WireCat test deal", stage: "New", amount: "1500.50" })
    const add = portal.calls.find((call) => call.method === "crm.deal.add")
    expect(add?.headers["Idempotency-Key"]).toBe(answer.operation_id)
    expect(add?.body).toEqual({
      fields: { title: "WireCat test deal", categoryId: 0, opportunity: 1500.5, currencyId: "EUR", UF_CRM_SOURCE: 41 },
    })
    const shown = await b24(["work", "--offline", "deals", "show", String(answer.deal.ref), "--json"], { portal })
    expect(item(shown)).toMatchObject({ title: "WireCat test deal" })
  })

  it("--field with no key before its = is refused before any request", async () => {
    const { portal, ref, calls } = await synced()
    const before = calls()
    for (const pair of ["=x", " =x"]) {
      const ran = await b24(["work", "deals", "update", ref("deals", 102), "--field", pair, "--json"], { portal })
      expect(ran.code).toBe(2)
      const error = ran.json().error as { code: string; message: string }
      expect(error.code).toBe("validation_error")
      expect(error.message).toContain("--field")
    }
    expect(calls()).toBe(before)
  })

  it("a write whose answer is lost is sent once, is outcome_unknown, and says to look before writing again", async () => {
    const { portal, ref } = await synced()
    portal.loseNextAnswer()
    const typed = ["work", "deals", "update", ref("deals", 102), "--title", "Example renamed", "--json"]
    const lost = await b24(typed, { portal })
    expect(lost.code).toBe(14)
    const error = lost.json().error as { message: string; details: { operation_id: string } }
    expect(error.message).not.toContain("--operation-id")
    expect(error.details.operation_id).toBeTruthy()
    expect(portal.writes()).toBe(1)
  })

  it("move and close go to a stage of the deal's own pipeline; delete asks first", async () => {
    const { portal, ref } = await synced()
    const deal = ref("deals", 102)
    expect(item(await b24(["work", "deals", "move", deal, "New", "--json"], { portal }))).toMatchObject({
      deal: { stage: "New", status: "open" },
    })
    expect(item(await b24(["work", "deals", "close", deal, "lost", "--json"], { portal }))).toMatchObject({
      deal: { stage: "Lost", status: "lost" },
    })
    portal.setAdmin(true)
    const writes = portal.writes()
    expect((await b24(["work", "deals", "delete", deal], { portal })).code).toBe(7)
    expect(portal.writes()).toBe(writes)
    expect(item(await b24(["work", "deals", "delete", deal, "--yes", "--json"], { portal }))).toMatchObject({
      removed: 1,
    })
    expect(portal.row("deal", 102)).toBeUndefined()
  })

  it("refuses under WCB24_READ_ONLY before any request", async () => {
    const { portal, ref, calls } = await synced()
    const before = calls()
    const ran = await b24(["work", "deals", "update", ref("deals", 102), "--title", "x"], {
      portal,
      env: { WCB24_READ_ONLY: "1" },
    })
    expect(ran.code).toBe(5)
    expect(calls()).toBe(before)
  })

  it("refuses a lead's close date and a close reason before any write", async () => {
    const { portal, ref } = await synced()
    expect(
      (await b24(["work", "leads", "update", ref("leads", 104), "--close-date", "2026-12-01"], { portal })).code,
    ).toBe(2)
    expect(
      (await b24(["work", "deals", "close", ref("deals", 102), "won", "--reason", "Example"], { portal })).code,
    ).toBe(2)
    expect(portal.writes()).toBe(0)
  })
})
