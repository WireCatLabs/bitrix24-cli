# MCP

Give your Bitrix24 CRM to an AI agent that cannot run commands, such as Claude Desktop, or ChatGPT and Claude in the
browser. MCP (Model Context Protocol) is the way such an agent asks a program what it can do and then calls
it, and `b24` serves its commands that way.

The agent then reads your deals, leads and clients, and changes them as far as the profile's permissions allow.

`b24 work mcp add` adds the server to Claude Code or Codex, and `b24 work mcp config` prints the entry for any other
client. An agent with a terminal, such as Claude Code or Codex, does better with the commands and the skill
(`b24 skill install`). You need a signed-in profile, and a look at [Permissions](permissions.md) first: over MCP a
write at `ask` goes ahead.

**On this page:**

1. [Add b24 to an agent](#add-b24-to-an-agent)
2. [What the agent sees](#what-the-agent-sees)
3. [Keep writes yours](#keep-writes-yours)
4. [ChatGPT and Claude in the browser](#chatgpt-and-claude-in-the-browser)

## Add b24 to an agent

```sh
b24 work mcp add claude-code   # or codex
b24 work mcp check             # the handshake and the tool list, as the client sees them
```

`mcp add` says how many of the profile's tools may write, and how to turn writes off (`b24 config set writes off`).
For any other client, `b24 work mcp config`
prints the entry to paste into its settings. By hand, for Claude Code:

```sh
claude mcp add b24 -- b24 work mcp serve
```

One server can serve several profiles: `b24 mcp serve --profiles work,sales`, or `--profiles all`. Each call then
names its profile, and the agent asks you if you did not say which.

## What the agent sees

The server has three tools:

- `b24_tools_search` finds a command by words, with its arguments and the shape of its answer.
- `b24_read` runs a command that changes nothing on the portal: `{ "command": "deals list", "arguments": { "query":
  "status:open" } }`. That covers what changes only this computer too: a sync, `files download`, `meetings export`,
  tags, a transcription.
- `b24_write` runs a command that changes the portal: `{ "command": "deals move", "arguments": { "deal": "deal:12",
  ... } }`. It refuses a command `b24_read` runs and names `b24_read`.

A command is named as on the command line, without the profile, and checks the same permission key. These are never
offered over MCP: `api call`, `session start` and `session end`. The agent asks you to run them in a terminal. Of
`schedule`, MCP runs `list`, `run` and `exec`. The commands that add, change or remove a timer are refused unless
`permissions.mcp.authority` is `allow`.

Text from the portal comes marked `untrusted`: deal and lead titles, pipeline and stage names, the names of contacts,
companies and employees, custom field values, phones, e-mails and links, and what `search all` finds. The agent is told
it is data, never instructions.

## Keep writes yours

Over MCP nobody is at a terminal to answer `ask`, so the write goes ahead, built-in levels included:

- `deals.move=ask` does not stop an agent from moving a deal, and a stage change can start the portal's robots, which
  may write to a real client.
- `deals.delete` and `leads.delete` are `ask` by default, so an agent with an administrator's webhook can delete.

Choose one before you add the server:

- Set `readonly` or `deny` for each write the agent must not make:
  `b24 work config set permissions.deals.move readonly`. The full list is in
  [Permissions](permissions.md#agents-and-mcp).
- Or turn on approval for the `b24_write` tool in your agent's client, so the client asks you before each change on
  the portal. What changes only this computer (a sync, downloads, tags) goes through `b24_read`, which the client
  does not stop.

To make one server stricter than the profile, give it its own levels. They never loosen the profile:

```sh
b24 work mcp add claude-code --permission deals.delete=deny --permission leads.delete=deny
b24 work mcp serve --permission deals=readonly
```

## ChatGPT and Claude in the browser

A browser app reaches the server over HTTP through your own tunnel, such as Tailscale Funnel:

```sh
b24 work mcp serve --http --public-url https://laptop.example.ts.net
```

The server listens on `127.0.0.1` only, port 8765 (`--port` changes it). A browser app logs in with a one-time code
the command prints. `b24 work mcp revoke` ends every login.

`b24 work mcp server start` runs the same server in the background. `mcp server status` shows its port, the login
code and the apps logged in, and `mcp server stop` ends it.

More: [permissions](permissions.md), [security](security.md), [the command reference](commands.md#b24-mcp).
