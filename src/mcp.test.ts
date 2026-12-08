import { describeProgram } from "@wirecat/cli-base/commands"
import { changesAuthorityAt, readsOverMcpAt, staysLocalAt } from "@wirecat/cli-core"
import { toolsFromCommands } from "@wirecat/cli-core/mcp"
import { mcpOverStdio, ownCatalogue } from "@wirecat/cli-core/testing"
import { expect, it } from "vitest"
import { permissions } from "./config.js"
import { createProgram, run } from "./program.js"
import { signedIn } from "./testing/harness.js"

const serve = () =>
  mcpOverStdio((streams) =>
    run(["personal", "mcp", "serve"], {
      tty: false,
      streams: { data: () => {}, diagnostic: () => {} },
      keyring: signedIn(),
      ...streams,
    } as Parameters<typeof run>[1]),
  )

it("an agent that asks to find a contact finds people list first", async () => {
  const mcp = await serve()
  try {
    const found = (await mcp.call("b24_tools_search", { query: "find a contact" })).body as {
      items: { command: string }[]
    }
    expect(found.items[0]?.command).toBe("people list")
  } finally {
    expect(await mcp.close()).toBe(0)
  }
})

it("serves search, read and write, and runs a command through the CLI", async () => {
  const mcp = await serve()
  try {
    expect((await mcp.tools()).sort()).toEqual(["b24_read", "b24_tools_search", "b24_write"])
    const doctor = await mcp.call("b24_read", { command: "doctor" })
    expect(doctor.body).toMatchObject({ item: { version: expect.any(String) } })
  } finally {
    expect(await mcp.close()).toBe(0)
  }
})

it("pins b24's own commands an agent can find, and offers schedule run but never schedule exec or api call", async () => {
  const program = createProgram()
  const authority = changesAuthorityAt(program)
  const options = {
    includeUnavailable: true,
    exclude: [["mcp"]],
    authority,
    fetchOnly: readsOverMcpAt(program),
    fetches: staysLocalAt(program),
    permissions,
  }
  await expect(`${JSON.stringify(ownCatalogue(program, options), null, 2)}\n`).toMatchFileSnapshot(
    "../contracts/mcp-catalogue.json",
  )
  const tools = toolsFromCommands(describeProgram(program), options)
  const catalogue = Object.fromEntries(tools.map((tool) => [tool.command, tool.writes ? "write" : "read"]))
  expect(Object.keys(catalogue)).not.toContain("api call")
  const schedule = Object.keys(catalogue).filter((command) => command.startsWith("schedule "))
  expect(schedule.filter((command) => !authority(command.split(" ")))).toEqual([
    "schedule list",
    "schedule agents list",
    "schedule run",
  ])
  expect(catalogue["deals update"]).toBe("write")
})
