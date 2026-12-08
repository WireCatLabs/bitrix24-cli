import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { neverAnswers, runScopeCases } from "@wirecat/cli-core/testing"
import { beforeAll, describe, expect, it } from "vitest"
import type { FetchLike } from "./bitrix/transport.js"
import { definition } from "./program.js"
import { seededCrm } from "./testing/fake-crm.js"
import { FAKE_HOOK, ok } from "./testing/fake-portal.js"
import { b24, signedIn, synced } from "./testing/harness.js"

const PRODUCT = { ID: "11", NAME: "Chair", PRICE: "99.90", CURRENCY_ID: "EUR", ACTIVE: "Y", SECTION_ID: "2" }
const USER = { ID: "7", NAME: "Anna", LAST_NAME: "Admin", EMAIL: "anna@example.test" }
const PHONE_FILE = join(mkdtempSync(join(tmpdir(), "run-scope-phone-")), "phone")
writeFileSync(PHONE_FILE, "+79000000001\n")

const portal = () => {
  const crm = seededCrm({
    "user.current": ok(USER),
    "user.admin": ok(true),
    "user.get": ok([USER]),
    "crm.product.list": ok([PRODUCT], { total: 1 }),
    "crm.product.get": ok(PRODUCT),
    "crm.item.get": ok({ item: {} }),
    "voximplant.statistic.get": ok([]),
    "crm.duplicate.findbycomm": ok({ LEAD: [104] }),
  })
  crm.putCommentFile("deal", 102, 900, { id: 901, name: "notes.txt", bytes: "Example notes" })
  return crm
}

// The writes name stored deals and leads, so each case gets its own copy of one synced store.
let seeded = ""
// The cases are built before the store is synced, so they name the refs the seeded sync gives; beforeAll checks them.
const REFS = { deals: "deal:1", leads: "lead:1" }
beforeAll(async () => {
  seeded = join(mkdtempSync(join(tmpdir(), "run-scope-seed-")), "store.db")
  process.env.MESSAGING_STORE = seeded
  await b24(["work", "config", "set", "crm.bitrix24:example.bitrix24.test.unassigned", "7", "--json"])
  const { ref } = await synced(portal())
  expect([ref("deals", 102), ref("leads", 104)]).toEqual([REFS.deals, REFS.leads])
})

const options = (fetch: FetchLike) => {
  const store = join(mkdtempSync(join(tmpdir(), "run-scope-")), "store.db")
  copyFileSync(seeded, store)
  return {
    tty: false,
    keyring: signedIn(),
    fetch,
    sleep: async () => {},
    env: { ...process.env, MESSAGING_STORE: store },
    stdin: Object.assign(Readable.from([`${FAKE_HOOK}\n`]), { isTTY: false }),
  }
}

describe("every remote command runs inside cli-core's run", () => {
  const writes = (noun: "deals" | "leads", pipeline: string, stage: string) => ({
    [`${noun} create`]: ["work", noun, "create", "--title", "WireCat test", "--pipeline", pipeline],
    [`${noun} update`]: ["work", noun, "update", REFS[noun], "--title", "Example renamed"],
    [`${noun} move`]: ["work", noun, "move", REFS[noun], stage],
    [`${noun} close`]: ["work", noun, "close", REFS[noun], "lost"],
    [`${noun} delete`]: ["work", noun, "delete", REFS[noun], "--yes"],
  })
  for (const { name, run } of runScopeCases({
    definition: definition(),
    commands: {
      "session start": ["work", "session", "start"],
      "session status": ["work", "session", "status", "--check"],
      sync: ["work", "sync"],
      ...writes("deals", "Example sales", "New"),
      ...writes("leads", "Leads", "Unprocessed"),
      "people list": ["work", "people", "list"],
      "people show": ["work", "people", "show", "101"],
      "people create": ["work", "people", "create", "--first-name", "Anna"],
      "people update": ["work", "people", "update", "101", "--last-name", "Example"],
      "organizations list": ["work", "organizations", "list"],
      "organizations show": ["work", "organizations", "show", "100"],
      "organizations create": ["work", "organizations", "create", "--name", "Example"],
      "organizations update": ["work", "organizations", "update", "100", "--name", "Example Ltd"],
      "products list": ["work", "products", "list"],
      "products show": ["work", "products", "show", "11"],
      "activities create": ["work", "activities", "create", "comment", "--subject", REFS.deals, "--text", "Example"],
      "users list": ["work", "users", "list"],
      "users show": ["work", "users", "show", "7"],
      "records by-phone": ["work", "records", "by-phone", "--phone-file", PHONE_FILE],
      "api call": ["work", "api", "call", "crm.deal.update", "--body", '{"id":102,"fields":{"title":"Example"}}'],
      "meetings sync": ["work", "meetings", "sync"],
      "files list": ["work", "files", "list", "--deal", "1"],
      "files download": ["work", "files", "download", "deal:102:comment:900.901"],
    },
    skip: {
      "mcp serve": "listens until stopped; src/mcp.test.ts and src/permissions.test.ts run it",
      "schedule run": "starts the schedule's entry as its own process; src/schedule.test.ts runs it against a fake one",
      "schedule exec": "the timer's entry, which starts a process; src/schedule.test.ts runs it against a fake one",
      "meetings list": "reads the store only: the portal's call history has no search for a live list",
      "meetings show": "reads the store only: the portal's call history has no search for a live list",
      "meetings transcribe": "needs a local speech model first; src/calls/calls.test.ts runs it with a fake one",
      "calls export":
        "off until export_calls is on and two denied methods are allowed, and needs the application sign-in; " +
        "src/calls/export.test.ts runs it against a strict fake",
      "files sync":
        "reads only the copy's deals changed in the last files.days, and the seeded copy's are older, so it asks the " +
        "portal nothing; cli-core's crm/cli files tests run it against a fake CRM",
      "models download": "cli-core's modelCatalogueCommand downloads hundreds of MB; cli-core tests it",
      setup: "asks its questions in a terminal; its check is the same checkedWebhook that session start runs here",
      "setup apply": "takes its answers as JSON on stdin; src/setup/flow.test.ts drives it against the fake",
      "setup run": "takes its answers as JSON on stdin; src/setup/flow.test.ts drives it against the fake",
      doctor: "cli-core's appDoctorCommand: 0.598.0 answers --online under the process run, a cli-core fix",
    },
    answering: () => options(portal().fetch),
    silent: () => options(neverAnswers),
  }))
    it(name, run)
})
