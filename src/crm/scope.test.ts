import { memoryKeyring } from "@wirecat/cli-base"
import { openCache } from "@wirecat/cli-core"
import { describe, expect, it, vi } from "vitest"
import { fakeCrm } from "../testing/fake-crm.js"
import { FAKE_HOOK } from "../testing/fake-portal.js"
import { b24, type Ran } from "../testing/harness.js"

const SCOPE = "crm.bitrix24:example.bitrix24.test.scope"
const UNASSIGNED = "crm.bitrix24:example.bitrix24.test.unassigned"
const OWN = 7
const OTHER = 9
const INTEGRATION = 15

const portal = () => {
  const crm = fakeCrm()
  const deal = (title: string, assignedById: number) =>
    crm.put("deal", { title, categoryId: 0, stageId: "PREPARATION", assignedById })
  const ids = { own: deal("Own", OWN), other: deal("Other's", OTHER), form: deal("Website form", INTEGRATION) }
  crm.put("lead", { title: "Other's lead", stageId: "IN_PROCESS", assignedById: OTHER })
  return { crm, ids }
}

const sync = async (crm: ReturnType<typeof fakeCrm>) => {
  const ran = await b24(["work", "sync", "--json"], { portal: crm })
  return (ran.json() as { item: Record<string, unknown> }).item
}

/** The deals or leads the copy holds; an offline read shows a non-administrator only its own (SEC-197). */
const titles = async (kind: "deals" | "leads" = "deals") => {
  const { DatabaseSync } = await import("node:sqlite")
  const database = new DatabaseSync(process.env.MESSAGING_STORE as string, { readOnly: true })
  try {
    return (database.prepare(`SELECT title FROM ${kind} WHERE deleted_at IS NULL`).all() as { title: string }[])
      .map(({ title }) => title)
      .sort()
  } finally {
    database.close()
  }
}

const saved = (item: Record<string, unknown>, kind: string) =>
  (item.synced as { kind: string; saved: number }[]).find((one) => one.kind === kind)?.saved

/** Whether any row of the store holds the text, in any table: what the copy keeps, whatever its schema. */
const holds = async (text: string) => {
  const { DatabaseSync } = await import("node:sqlite")
  const database = new DatabaseSync(process.env.MESSAGING_STORE as string, { readOnly: true })
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    return tables.some(({ name }) =>
      database
        .prepare(`SELECT * FROM "${name}"`)
        .all()
        .some((row) => JSON.stringify(row).includes(text)),
    )
  } finally {
    database.close()
  }
}

const set = async (setting: string, value: string) =>
  expect((await b24(["work", "config", "set", setting, value, "--json"])).code).toBe(0)

describe("sync scope", () => {
  it("copies the signed-in user's deals when no one is chosen, and only the chosen ones once some are", async () => {
    const { crm } = portal()
    expect((await b24(["work", "config", "unset", UNASSIGNED, "--json"])).code).toBe(0)
    expect((await sync(crm)).scope).toEqual({ mode: "mine", self: "7", also: [] })
    expect(await titles()).toEqual(["Own"])
    expect(await titles("leads")).toEqual([])
    const first = crm.calls.filter(({ method }) => method === "crm.deal.list")
    expect(first[0]?.body.filter).toContainEqual(["assignedById", "in", [OWN]])

    await set(UNASSIGNED, `${OWN},${INTEGRATION}`)
    expect((await sync(crm)).scope).toEqual({ mode: "mine", self: "7", also: [String(OWN), String(INTEGRATION)] })
    expect(await titles()).toEqual(["Own", "Website form"])
    const listed = crm.calls.filter(({ method }) => method === "crm.deal.list")
    expect(listed.at(-1)?.body.filter).toContainEqual(["assignedById", "in", [OWN, INTEGRATION]])
  })

  it("drops a deal given to another user at the next sync", async () => {
    const { crm, ids } = portal()
    await sync(crm)
    crm.setClock(Date.now())
    crm.put("deal", { ...crm.row("deal", ids.own), assignedById: OTHER })
    const item = await sync(crm)
    expect((item.synced as Record<string, unknown>[]).find(({ kind }) => kind === "deal")).toMatchObject({
      round: "changes",
      out_of_scope: 1,
    })
    expect(await titles()).toEqual([])
  })

  it("refuses scope all to an administrator too, and copies only their own once set to mine", async () => {
    const { crm } = portal()
    crm.setAdmin(true)
    await set(SCOPE, "all")
    const ran = await b24(["work", "sync", "--json"], { portal: crm })
    expect(ran.code).not.toBe(0)
    const error = ran.json().error as { code: string; reason: string; message: string }
    expect(error).toMatchObject({ code: "configuration_error", reason: "bitrix.scope-all-refused" })
    expect(error.message).toContain(`config set ${SCOPE} mine`)
    expect(await titles()).toEqual([])

    await set(SCOPE, "mine")
    await sync(crm)
    expect(await titles()).toEqual(["Own"])
    expect(await titles("leads")).toEqual([])
  })

  it("brings a deal given to the user, drops one given away, and marks a deleted one", async () => {
    const { crm, ids } = portal()
    await sync(crm)
    crm.setClock(Date.now())
    crm.put("deal", { ...crm.row("deal", ids.other), assignedById: OWN })
    crm.put("deal", { ...crm.row("deal", ids.own), assignedById: OTHER })
    await sync(crm)
    expect(await titles()).toEqual(["Other's"])

    crm.remove("deal", ids.other)
    // The id pass marks only rows saved an hour before it started, so a row a sync is still writing is never taken.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * 3_600_000 })
    try {
      await b24(["work", "sync", "--rescan", "--allow-deletions", "1", "--json"], { portal: crm })
    } finally {
      vi.useRealTimers()
    }
    expect(await titles()).toEqual([])
  })

  it("refuses scope all to an employee, and copies their own under mine", async () => {
    const { crm } = portal()
    crm.putDepartment({ ID: "1", NAME: "Example company", UF_HEAD: String(OTHER) })
    await set(SCOPE, "all")
    const ran = await b24(["work", "sync", "--json"], { portal: crm })
    expect(ran.code).not.toBe(0)
    const error = ran.json().error as { code: string; message: string }
    expect(error.code).toBe("configuration_error")
    expect(error.message).toContain("never copies the whole CRM")
    expect(error.message).toContain(`config set ${SCOPE} mine`)
    expect(await titles()).toEqual([])

    await set(SCOPE, "mine")
    await sync(crm)
    expect(await titles()).toEqual(["Own"])
  })

  it("still reads people and organizations live under scope all, as its refusal says to", async () => {
    const { crm } = portal()
    crm.put("contact", {
      name: "Stranger",
      assignedById: OTHER,
      phone: [{ valueType: "WORK", value: "+7 900 000-00-01" }],
    })
    crm.put("company", { title: "Stranger's", assignedById: OTHER })
    await set(SCOPE, "all")
    const people = await b24(["work", "people", "list", "--json"], { portal: crm })
    expect(people.json().items).toEqual([expect.objectContaining({ name: "Stranger" })])
    expect(people.json().items).toEqual([expect.not.objectContaining({ phones: expect.anything() })])
    const organizations = await b24(["work", "organizations", "list", "--json"], { portal: crm })
    expect(organizations.json().items).toEqual([expect.objectContaining({ name: "Stranger's" })])
  })

  it("lets an employee choose only themselves, a dismissed user or a non-employee, re-checked every sync", async () => {
    const { crm } = portal()
    crm.putDepartment({ ID: "1", NAME: "Example company", UF_HEAD: String(OTHER) })
    crm.putUser({ ID: String(INTEGRATION), NAME: "Website form", ACTIVE: false })
    crm.put("deal", { title: "Colleague's", categoryId: 0, stageId: "PREPARATION", assignedById: OTHER })
    crm.putUser({ ID: String(OTHER), NAME: "Colleague" })
    await set(SCOPE, "mine")
    await set(UNASSIGNED, `${OWN},${INTEGRATION},${OTHER}`)
    const item = await sync(crm)
    expect(item.scope).toEqual({ mode: "mine", self: "7", also: [String(OWN), String(INTEGRATION)] })
    expect(item.issues).toContainEqual(
      expect.objectContaining({
        reason: "crm.unassigned-dropped",
        message: expect.stringContaining(`names user ${OTHER}, not chosen: a working colleague`),
      }),
    )
    expect(await titles()).toEqual(["Own", "Website form"])

    crm.putUser({ ID: String(INTEGRATION), NAME: "Website form", ACTIVE: true })
    expect((await sync(crm)).scope).toEqual({ mode: "mine", self: "7", also: [String(OWN)] })
    expect(await titles()).toEqual(["Own"])

    crm.putUser({ ID: String(INTEGRATION), NAME: "Website form bot", USER_TYPE: "bot" })
    await sync(crm)
    expect(await titles()).toEqual(["Own", "Website form"])
  })

  it("keeps only the employee themselves when their webhook cannot read users", async () => {
    const { crm } = portal()
    crm.putDepartment({ ID: "1", NAME: "Example company", UF_HEAD: String(OTHER) })
    crm.withhold("user")
    await set(SCOPE, "mine")
    await set(UNASSIGNED, `${OWN},${INTEGRATION}`)
    const item = await sync(crm)
    expect(item.scope).toEqual({ mode: "mine", self: "7", also: [String(OWN)] })
    expect(JSON.stringify(item.issues)).toContain("lacks the user scope")
    expect(await titles()).toEqual(["Own"])
  })

  it("copies the employee's own deals when every user they chose is dropped", async () => {
    const { crm } = portal()
    crm.putDepartment({ ID: "1", NAME: "Example company", UF_HEAD: String(OTHER) })
    crm.putUser({ ID: String(OTHER), NAME: "Colleague" })
    await set(UNASSIGNED, String(OTHER))
    const item = await sync(crm)
    expect(item.scope).toEqual({ mode: "mine", self: "7", also: [] })
    expect(item.issues).toContainEqual(expect.objectContaining({ reason: "crm.unassigned-dropped" }))
    expect(await titles()).toEqual(["Own"])
  })

  it("lets an administrator choose a working colleague, and leaves out their own deals unless chosen", async () => {
    const { crm } = portal()
    crm.setAdmin(true)
    crm.putUser({ ID: String(INTEGRATION), NAME: "Shared sales account" })
    await set(UNASSIGNED, String(INTEGRATION))
    expect((await sync(crm)).scope).toEqual({ mode: "mine", self: "7", also: [String(INTEGRATION)] })
    expect(await titles()).toEqual(["Website form"])
  })

  it("leaves out a deal given to the webhook's own user in a round of changes unless chosen", async () => {
    const { crm, ids } = portal()
    crm.setAdmin(true)
    await set(UNASSIGNED, String(INTEGRATION))
    await sync(crm)
    crm.setClock(Date.now())
    crm.put("deal", { ...crm.row("deal", ids.other), title: "Given to the webhook's user", assignedById: OWN })
    await sync(crm)
    expect(await titles()).toEqual(["Website form"])
  })

  it("refuses an unassigned list with an entry that is not a user id when it is set", async () => {
    const ran = await b24(["work", "config", "set", UNASSIGNED, "15,bot", "--json"])
    expect(ran.code).not.toBe(0)
    expect(ran.json().error).toMatchObject({ code: "validation_error" })
    expect(String((ran.json().error as { message: string }).message)).toContain('not "bot"')
  })

  it("reads no deal under a malformed unassigned value already stored, and points to the setting, not a retry", async () => {
    const { crm } = portal()
    await set(SCOPE, "mine")
    const database = await openCache(String(process.env.MESSAGING_STORE))
    database
      .prepare("INSERT OR REPLACE INTO store_settings (key, value, at) VALUES (?, ?, 1)")
      .run(UNASSIGNED, JSON.stringify(["bot"]))
    database.close()
    const ran = await b24(["work", "sync", "--json"], { portal: crm })
    const answer = ran.json() as { item: Record<string, unknown>; next?: { step: string }[] }
    // The only step is the meaning model this machine lacks: no sync retry.
    expect(answer.next?.map(({ step }) => step)).toEqual(["models.download"])
    expect(String(answer.item.hint)).toContain(`b24 work config set ${UNASSIGNED}`)
    expect(await titles()).toEqual([])
  })

  it("reads the webhook's user id however its address spells it", async () => {
    const { crm } = portal()
    const keyring = memoryKeyring({ "bitrix24-cli:token:work": FAKE_HOOK.replace("/rest/7/", "/rest/07/") })
    const ran = await b24(["work", "sync", "--json"], { portal: crm, keyring })
    expect((ran.json() as { item: Record<string, unknown> }).item.scope).toEqual({
      mode: "mine",
      self: "7",
      also: [],
    })
    expect(crm.calls.find(({ method }) => method === "crm.deal.list")?.body.filter).toContainEqual([
      "assignedById",
      "in",
      [OWN],
    ])
    expect(await titles()).toEqual(["Own"])
  })

  it("copies only the user's clients: assigned to them, or named on their deals and leads", async () => {
    const { crm, ids } = portal()
    const contact = (name: string, assignedById: number) => crm.put("contact", { name, assignedById })
    const company = (title: string, assignedById: number) => crm.put("company", { title, assignedById })
    contact("Mine", OWN)
    const onDeal = contact("On my deal", OTHER)
    const onLead = contact("On my lead", OTHER)
    contact("Stranger", OTHER)
    company("My company", OWN)
    const client = company("My deal's company", OTHER)
    company("Strange company", OTHER)
    crm.put("deal", { ...crm.row("deal", ids.own), contactsId: [onDeal], companyId: client })
    crm.put("lead", { title: "Own lead", stageId: "IN_PROCESS", assignedById: OWN, contactsId: [onLead] })
    const full = await sync(crm)
    expect(saved(full, "person")).toBe(3)
    expect(saved(full, "organization")).toBe(2)
    const contacts = crm.calls.filter(({ method }) => method === "crm.contact.list").map(({ body }) => body.filter)
    expect(contacts).toContainEqual([["assignedById", "in", [OWN]]])
    expect(contacts).toContainEqual([["id", "in", [onDeal, onLead]]])

    crm.setClock(Date.now())
    contact("Another stranger", OTHER)
    contact("New mine", OWN)
    expect(saved(await sync(crm), "person")).toBe(1)
    const passes = crm.calls.filter(
      ({ method, body }) => method === "crm.deal.list" && JSON.stringify(body.select) === JSON.stringify(["id"]),
    )
    expect(passes.length).toBeGreaterThan(0)
    for (const { body } of passes) expect(body.filter).toContainEqual(["assignedById", "in", [OWN]])
  })

  it("keeps a contact assigned to the user on no deal when the scope narrows, and through a rescan", async () => {
    const { crm, ids } = portal()
    crm.setAdmin(true)
    crm.put("contact", { name: "Only mine", assignedById: OWN })
    const theirs = crm.put("contact", { name: "On their deal", assignedById: OTHER })
    crm.put("deal", { ...crm.row("deal", ids.other), contactsId: [theirs] })
    const contacts = async () => {
      const { openB24Store } = await import("../store.js")
      const store = await openB24Store(process.env)
      try {
        return await store.crm.count({ provider: "bitrix24", account: "example.bitrix24.test" }, "person")
      } finally {
        await store.close()
      }
    }
    await set(SCOPE, "mine")
    await set(UNASSIGNED, `${OWN},${OTHER}`)
    await sync(crm)
    const both = await contacts()
    await set(UNASSIGNED, String(OWN))
    await sync(crm)
    expect(await contacts()).toBe(both - 1)
    expect((await b24(["work", "sync", "--rescan", "--json"], { portal: crm })).code).toBe(0)
    expect(await contacts()).toBe(both - 1)
  })

  it("drops a contact given to a colleague at the next sync, phone and all", async () => {
    const { crm } = portal()
    const mine = crm.put("contact", {
      name: "Given away",
      assignedById: OWN,
      phone: [{ valueType: "WORK", value: "+7 900 000-00-02" }],
    })
    const stored = async () => {
      const { openB24Store } = await import("../store.js")
      const store = await openB24Store(process.env)
      try {
        return await store.crm.count({ provider: "bitrix24", account: "example.bitrix24.test" }, "person")
      } finally {
        await store.close()
      }
    }
    await sync(crm)
    expect(await holds("+7 900 000-00-02")).toBe(true)
    const before = await stored()
    crm.setClock(Date.now())
    crm.put("contact", { ...crm.row("contact", mine), assignedById: OTHER })
    await sync(crm)
    expect(await stored()).toBe(before - 1)
    expect(await holds("+7 900 000-00-02")).toBe(false)
  })

  it("reads no unchanged client again at a sync of changes, and lists the deals for clients once a sync", async () => {
    const { crm, ids } = portal()
    const client = crm.put("contact", { name: "On my deal", assignedById: OTHER })
    crm.put("deal", {
      ...crm.row("deal", ids.own),
      contactsId: [client],
      companyId: crm.put("company", { title: "Co" }),
    })
    await sync(crm)
    const filterOf = (body: { filter?: unknown }) => (body.filter ?? []) as unknown[][]
    const forClients = () =>
      crm.calls.filter(
        ({ method, body }) =>
          method === "crm.deal.list" &&
          JSON.stringify(body.select) === JSON.stringify(["id", "companyId", "contactId", "contactsId"]),
      )
    const byId = () =>
      crm.calls.filter(
        ({ method, body }) =>
          (method === "crm.contact.list" || method === "crm.company.list") &&
          filterOf(body).some(([field, op]) => field === "id" && op === "in"),
      )
    expect(forClients().filter(({ body }) => filterOf(body).length === 1)).toHaveLength(1)

    crm.setClock(Date.now())
    const [listed, read] = [forClients().length, byId().length]
    const quiet = await sync(crm)
    expect(saved(quiet, "person")).toBe(0)
    expect(byId().length).toBe(read)
    const lists = forClients().slice(listed)
    expect(lists.filter(({ body }) => filterOf(body).length === 1)).toHaveLength(1)
    expect(lists.filter(({ body }) => filterOf(body).some(([field]) => field === "updatedTime"))).toHaveLength(2)
  })

  it("brings the client of a deal given to the user at the next sync of changes", async () => {
    const { crm, ids } = portal()
    const client = crm.put("contact", { name: "Colleague's client", assignedById: OTHER })
    crm.put("deal", { ...crm.row("deal", ids.other), contactsId: [client] })
    expect(saved(await sync(crm), "person")).toBe(0)

    crm.setClock(Date.now())
    crm.put("deal", { ...crm.row("deal", ids.other), assignedById: OWN })
    const item = await sync(crm)
    expect(saved(item, "person")).toBe(1)
    expect((item.synced as { kind: string; round: string }[]).find(({ kind }) => kind === "person")?.round).toBe(
      "changes",
    )
  })

  it("fails a kind whose list answer has no items, rather than take it for the end of the list", async () => {
    const crm = fakeCrm({ "crm.deal.list": { body: { result: {} } } })
    const deal = ((await sync(crm)).synced as Record<string, unknown>[]).find(({ kind }) => kind === "deal")
    expect(deal?.error).toMatch(/without its items/)
  })
})

describe("offline reads of a profile that is not the administrator (SEC-197)", () => {
  it("shows only its own deals, refuses another user's, and finds no foreign client by e-mail", async () => {
    const { crm, ids } = portal()
    crm.setAdmin(true)
    const client = crm.put("contact", {
      name: "Their client",
      assignedById: OWN,
      email: [{ valueType: "WORK", value: "client@theirs.example" }],
    })
    crm.put("deal", { ...crm.row("deal", ids.own), contactsId: [client] })
    await set(SCOPE, "mine")
    await set(UNASSIGNED, `${OWN},${OTHER}`)
    await sync(crm)

    const read = (argv: string[], keyring = memoryKeyring({ "bitrix24-cli:token:work": FAKE_HOOK })) =>
      b24(["work", ...argv, "--offline", "--json"], { portal: crm, keyring })
    const colleague = memoryKeyring({ "bitrix24-cli:token:work": FAKE_HOOK.replace("/rest/7/", `/rest/${OTHER}/`) })
    const listed = (ran: Ran) => (ran.json() as { items: { title: string; ref: string }[] }).items
    const searched = async (keyring?: ReturnType<typeof memoryKeyring>) =>
      listed(await read(["search", "all", "client@theirs.example", "--only", "crm"], keyring)).length

    const all = listed(await read(["deals", "list"]))
    expect(all.map(({ title }) => title).sort()).toEqual(["Other's", "Own"])
    expect(await searched()).toBeGreaterThan(0)

    expect(listed(await read(["deals", "list"], colleague)).map(({ title }) => title)).toEqual(["Other's"])
    const own = all.find(({ title }) => title === "Own")?.ref as string
    const shown = await read(["deals", "show", own], colleague)
    expect(shown.json().error).toMatchObject({ code: "not_found" })
    expect(await searched(colleague)).toBe(0)
  })
})
