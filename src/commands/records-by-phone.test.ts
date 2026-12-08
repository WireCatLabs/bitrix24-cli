import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { seededCrm } from "../testing/fake-crm.js"
import { ok } from "../testing/fake-portal.js"
import { b24 } from "../testing/harness.js"

it("records by-phone answers the leads and contacts under a number with status and time, read by id", async () => {
  const crm = seededCrm({
    // apidocs crm.duplicate.findbycomm: the ids of each kind found, keyed by the kind.
    "crm.duplicate.findbycomm": () => ok({ LEAD: [lead, junk, converted], CONTACT: [contact] }),
  })
  const lead = crm.put("lead", { title: "Example call", stageId: "NEW", createdTime: "2026-12-01T10:00:00+03:00" })
  const junk = crm.put("lead", { title: "Example missed call", stageId: "JUNK" })
  const converted = crm.put("lead", { title: "Example old enquiry", stageId: "CONVERTED" })
  const contact = crm.put("contact", { name: "Example", createdTime: "2025-06-06T10:00:00+03:00" })
  const file = join(mkdtempSync(join(tmpdir(), "b24-phone-")), "phone")
  writeFileSync(file, "+79000000001\n")

  const ran = await b24(["work", "records", "by-phone", "--phone-file", file, "--json"], { portal: crm })
  expect(ran.code, ran.err).toBe(0)
  const { items } = ran.json() as { items: Record<string, unknown>[] }
  expect(items.map(({ kind, id, status }) => [kind, id, status])).toEqual([
    ["lead", String(lead), "open"],
    ["lead", String(junk), "junk"],
    ["lead", String(converted), "converted"],
    ["person", String(contact), null],
  ])
  expect(items[0]?.created_at).toBe("2026-12-01T07:00:00.000Z")
  const asked = crm.calls.find(({ method }) => method === "crm.duplicate.findbycomm")
  expect(asked?.body).toEqual({ type: "PHONE", values: ["+79000000001"] })
  expect(JSON.stringify(items)).not.toContain("Example")
})
