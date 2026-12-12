# Obsidian Lens — web app

Next.js app for **Obsidian Lens**, a read-only viewer for the Obsidian vaults in `../knowledge/`. See the [project README](../README.md) for features and the full command list.

## Getting Started

Run every command from this `web/` directory (vaults are read from `../knowledge`):

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and pick a vault.

## Install & dependency audit

Use `npm ci` (not `npm install`) for reproducible installs from `package-lock.json`:

```bash
npm ci
```

Run `npm run audit:deps` before releases to audit production dependencies (`npm audit --package-lock-only --omit=dev`).

## Agent environment variables

The in-app agent (chat, MCP, `/agent/render`) is configured through environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_ALLOWED_HOSTS` | `localhost,127.0.0.1,[::1]` | Comma-separated `Host` allowlist for agent requests. Required when serving behind a real domain, e.g. `vault.example.com,localhost`. An entry may carry a port (`vault.example.com:8443`); an entry without a port matches any port. |
| `AGENT_TRUST_PROXY` | unset | Set to `1` or `true` to honour `X-Forwarded-Host` when running behind a reverse proxy. Otherwise the header is ignored. |
| `AGENT_MCP_BASE_URL` | derived | Base URL the MCP callback uses. If unset it is derived from `HOSTNAME` (ignored when empty, `0.0.0.0`, `::` or `[::]`, then `127.0.0.1` is used) and `PORT` (default `3000`). Set `HOSTNAME` or `AGENT_MCP_BASE_URL` when binding to a specific IP; the MCP route also accepts the server's own callback `host:port`. |
| `XDG_STATE_HOME` | unset | If set to an absolute path, agent state lives in `$XDG_STATE_HOME/obsidian-lens`. Otherwise `~/.local/state/obsidian-lens`. |
| `AGENT_CLAUDE_CWD` | under the state dir | Override the working directory used for the Claude CLI. |
| `AGENT_CODEX_HOME` | under the state dir | Override the Codex home directory. |

`/agent/render` is concurrency-limited and may return `429` when the server is overloaded; clients should retry later.

**MCP callback ownership.** Before each agent run the server probes its own MCP callback URL and sends the bearer token only if the answer proves it reached this process (a failed probe is cached for 60 s). The probe goes over loopback HTTP, so it cannot stop an active relay: another local user listening on an unowned callback port can forward each probe to this server and pass it. When you bind the server to a specific address (for example `next start -H ::1`), set `HOSTNAME` or `AGENT_MCP_BASE_URL` to that address, so the callback never falls back to a `127.0.0.1` port someone else may own.
