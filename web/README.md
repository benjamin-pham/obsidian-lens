This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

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
| `XDG_STATE_HOME` | unset | If set to an absolute path, agent state lives in `$XDG_STATE_HOME/obsidian-web`. Otherwise `~/.local/state/obsidian-web` (previously `/tmp/vault-agent`). |
| `AGENT_CLAUDE_CWD` | under the state dir | Override the working directory used for the Claude CLI. |
| `AGENT_CODEX_HOME` | under the state dir | Override the Codex home directory. |

`/agent/render` is concurrency-limited and may return `429` when the server is overloaded; clients should retry later.

**MCP callback ownership.** Before each agent run the server probes its own MCP callback URL and sends the bearer token only if the answer proves it reached this process (a failed probe is cached for 60 s). The probe goes over loopback HTTP, so it cannot stop an active relay: another local user listening on an unowned callback port can forward each probe to this server and pass it. When you bind the server to a specific address (for example `next start -H ::1`), set `HOSTNAME` or `AGENT_MCP_BASE_URL` to that address, so the callback never falls back to a `127.0.0.1` port someone else may own.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
