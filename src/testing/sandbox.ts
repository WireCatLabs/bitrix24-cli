import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeEach } from "vitest"
import { ARGV_LOG } from "./argv-log.js"

const saved = { ...process.env }

// cli-base's setup already gave this file a fresh TMPDIR and HOME, a keyring that throws and no network, and points
// every folder and store variable at them (WC-TEST-1, WC-STORE-14). The config folder is set only because tests
// write into it by name.
process.env.WCB24_CONFIG_DIR = join(tmpdir(), "config")
process.env.WCB24_NO_UPDATE_CHECK = "1"
process.env.WCB24_TEST_ARGV_LOG = ARGV_LOG
delete process.env.WCB24_PROFILE
delete process.env.WCB24_READ_ONLY
delete process.env.AI_AGENT
delete process.env.CLAUDECODE

// The portal's pace is kept in the state folder on the real clock, and a sync's cursor in the store: a test of one
// file would otherwise use up the pace, or read only what changed since another test's sync.
// Nothing is chosen, as on a new install: a sync copies the signed-in user 7's deals, the fake portal's own.
// The store sits in memory where Linux offers it: SQLite syncs every commit to disk, and on a busy disk one sync took
// 0.3 s, so one test's sync waited 7 s on the disk alone.
const MEMORY = "/dev/shm"
const stores = existsSync(MEMORY) ? mkdtempSync(join(MEMORY, "b24-test-")) : tmpdir()

// Opening a new store takes about 0.6 s, but Windows runners stall for over 10 s now and then, and vitest's
// default hook limit is 10 s while CI gives each test 20 s.
const STORE_OPEN_LIMIT_MS = 30_000

beforeEach(async () => {
  const own = mkdtempSync(join(stores, "test-"))
  process.env.WCB24_STATE_DIR = join(own, "state")
  process.env.MESSAGING_STORE = join(own, "store.db")
  const { openB24Store } = await import("../store.js")
  await (await openB24Store(process.env)).close()
}, STORE_OPEN_LIMIT_MS)

afterAll(() => {
  if (stores !== tmpdir()) rmSync(stores, { recursive: true, force: true })
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})
