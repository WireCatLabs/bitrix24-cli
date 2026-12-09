import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { seededCrm } from "../testing/fake-crm.js"
import { ok } from "../testing/fake-portal.js"
import { b24 } from "../testing/harness.js"

it("records lookup answers the records under a number, open or closed, with what a converted lead became and the contacts' deals", async () => {
  const crm = seededCrm({
    // apidocs crm.duplicate.findbycomm: the ids of each kind found, keyed by the kind.
    "crm.duplicate.findbycomm": () => ok({ LEAD: [lead, junk, converted], CONTACT: [contact] }),
  })
  const lead = crm.put("lead", { title: "Example call", stageId: "NEW", createdTime: "2026-12-01T10:00:00+03:00" })
  const junk = crm.put("lead", { title: "Example missed call", stageId: "JUNK" })
  const converted = crm.put("lead", { title: "Example old enquiry", stageId: "CONVERTED" })
  const contact = crm.put("contact", { name: "Example", createdTime: "2025-06-06T10:00:00+03:00" })
  const became = crm.put("contact", { name: "Example buyer", leadId: converted })
  const deal = crm.put("deal", { title: "Example order", stageId: "WON", leadId: converted, contactsId: [became] })
  const other = crm.put("contact", { name: "Example colleague" })
  const open = crm.put("deal", { title: "Example repeat order", stageId: "NEW", contactsId: [other, contact] })
  const lost = crm.put("deal", { title: "Example lost order", stageId: "LOSE", contactsId: [contact] })
  crm.put("deal", { title: "Example unrelated order", stageId: "NEW", contactsId: [other] })
  const file = join(mkdtempSync(join(tmpdir(), "b24-phone-")), "phone")
  writeFileSync(file, "+79000000001\n")

  const ran = await b24(["work", "records", "lookup", "--file", file, "--json"], { portal: crm })
  expect(ran.code, ran.err).toBe(0)
  const { items } = ran.json() as { items: Record<string, unknown>[] }
  expect(items.map(({ kind, id, status }) => [kind, id, status])).toEqual([
    ["lead", String(lead), "open"],
    ["lead", String(junk), "closed"],
    ["lead", String(converted), "closed"],
    ["person", String(contact), null],
    ["deal", String(deal), "closed"],
    ["person", String(became), null],
    ["deal", String(lost), "closed"],
    ["deal", String(open), "open"],
  ])
  expect(items[0]?.created_at).toBe("2026-12-01T07:00:00.000Z")
  expect(items.every(({ updated_at }) => typeof updated_at === "string" && !Number.isNaN(Date.parse(updated_at)))).toBe(
    true,
  )
  const asked = crm.calls.find(({ method }) => method === "crm.duplicate.findbycomm")
  expect(asked?.body).toEqual({ type: "PHONE", values: ["+79000000001"] })
  const byContact = crm.calls.filter(({ body }) => JSON.stringify(body).includes('"contactsId","in"'))
  expect(byContact.map(({ method }) => method)).toEqual(["crm.deal.list"])
  expect(JSON.stringify(items)).not.toContain("Example")
})

it("records lookup --target adds the bound record with its status when the number does not find it", async () => {
  const crm = seededCrm({ "crm.duplicate.findbycomm": () => ok({ CONTACT: [contact] }) })
  const contact = crm.put("contact", { name: "Example" })
  const deal = crm.put("deal", { title: "Example order", stageId: "LOSE" })
  const file = join(mkdtempSync(join(tmpdir(), "b24-phone-")), "phone")
  writeFileSync(file, "+79000000001\n")

  for (const target of [`deal:crm:${deal}`, `person:crm:${contact}`]) {
    const ran = await b24(["work", "records", "lookup", "--file", file, "--target", target, "--json"], { portal: crm })
    expect(ran.code, ran.err).toBe(0)
    const { items } = ran.json() as { items: Record<string, unknown>[] }
    const deals = target.startsWith("deal") ? [["deal", String(deal), "closed"]] : []
    expect(items.map(({ kind, id, status }) => [kind, id, status])).toEqual([
      ["person", String(contact), null],
      ...deals,
    ])
  }
})

it("records lookup still answers the leads and contacts when the employee may not read deals", async () => {
  const crm = seededCrm({
    "crm.duplicate.findbycomm": () => ok({ CONTACT: [contact] }),
    "crm.deal.list": () => ({
      status: 403,
      body: { error: { code: "BITRIX_REST_V3_EXCEPTION_ACCESSDENIEDEXCEPTION", message: "Access denied" } },
    }),
  })
  const contact = crm.put("contact", { name: "Example" })
  const file = join(mkdtempSync(join(tmpdir(), "b24-phone-")), "phone")
  writeFileSync(file, "+79000000001\n")

  const ran = await b24(["work", "records", "lookup", "--file", file, "--json"], { portal: crm })
  expect(ran.code, ran.err).toBe(0)
  const { items } = ran.json() as { items: Record<string, unknown>[] }
  expect(items.map(({ kind, id }) => [kind, id])).toEqual([["person", String(contact)]])
})
