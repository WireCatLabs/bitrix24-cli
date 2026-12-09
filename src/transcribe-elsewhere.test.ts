import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type ElsewhereContext, fetchesOnly, fetchesOnlyAt, isOtherServiceCall } from "@wirecat/cli-core"
import type { Command } from "commander"
import { describe, expect, it } from "vitest"
import { createProgram } from "./program.js"

const PATH = ["meetings", "transcribe"]

const at = (root: Command): Command => {
  let command = root
  for (const word of PATH) command = command.commands.find((one) => one.name() === word) as Command
  return command
}

const contextWith = (configured: Record<string, unknown>, shared?: "local" | "openai"): ElsewhereContext => {
  const folder = mkdtempSync(join(tmpdir(), "b24-elsewhere-"))
  if (shared) writeFileSync(join(folder, "config.json"), JSON.stringify({ speech: { engine: shared } }))
  return { env: { WIRECAT_CONFIG_DIR: folder, MESSAGING_STORE: join(folder, "messages.db") }, configured }
}

// b24 has no transcribe_* settings of its own, so only wcat models speech picks the engine.
describe("meetings transcribe leaves this computer only when wcat models speech chose a service", () => {
  const root = createProgram()
  const transcribe = at(root)

  it("wcat models speech openai makes it processed elsewhere, so MCP runs it in the service lane", () => {
    const context = contextWith({ transcribe_engine: "local" }, "openai")
    expect(isOtherServiceCall(transcribe, context)).toBe(true)
    expect(fetchesOnlyAt(root, () => context)(PATH)).toBe(false)
  })

  it.each([
    ["no shared engine, whatever the profile says", contextWith({ transcribe_engine: "openai" })],
    ["wcat models speech local", contextWith({}, "local")],
  ])("%s keeps it a fetch", (_, context) => {
    expect(isOtherServiceCall(transcribe, context)).toBe(false)
    expect(fetchesOnlyAt(root, () => context)(PATH)).toBe(true)
  })

  it("counts as leaving where no settings are at hand", () => {
    expect(fetchesOnly(transcribe)).toBe(false)
    expect(isOtherServiceCall(transcribe)).toBe(true)
  })
})
