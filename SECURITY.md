# Security

Read this before you use Front Desk with real projects.

## What it does on your PC

- **It starts AI agents that change files and run commands**, without a person looking at each step. That is its purpose. An agent can
  misunderstand a card, and text it reads (a web page, an issue, a file) can try to mislead it.
- **Limited access** (the default) leaves the fence to each agent's own program: Codex runs in its `workspace-write` sandbox, Claude Code with
  `acceptEdits` and only the commands you allowed in `permissions\`, Antigravity with `--sandbox`. Front Desk adds no sandbox of its own. An agent that you add yourself has the limits you give it in `args`.
- **Full access** removes those fences: every agent can run any command as you, in any folder, and the dispatcher gets a PowerShell. Rules
  like "do not push" are then only instructions. Use it only on a PC, and with accounts, where a mistake is something you can undo.
- **Changing itself:** if you switched it on, an agent's change to the page goes live after an automatic check, without you reading it.
  Changes to the engine wait for your click. The runner, the checker and the updater are outside the folder that these agents get.

Keep backups. Work in git projects. Do not point `roots` at folders with secrets.

## What listens where

| Port | When | Who can reach it |
|---|---|---|
| 8941 | while the window is open, and 10 minutes after | this PC only (`127.0.0.1`). It checks Host and Origin and needs a header that other websites cannot send. **Any program that runs as you on this PC can use it.** |
| 8942 | only after you connected a phone | your local network (all network cards). TLS with a certificate made on this PC; each phone has its own key and trusts only that certificate |
| 8943 | 15 minutes, only while you connect a phone | your local network, **plain HTTP**: a page with the app and nothing else. The secret part of the code stays in the phone's browser |

The Windows firewall may ask you about the phone ports; allow private networks only. Do not forward these ports to the internet. Away from home, use a private network such as Tailscale.
A connected phone can do what you do on the board: write to the dispatcher, add, stop and merge cards, pause new cards, switch agents on and off. It cannot change the access button, connect another phone or change the window, and it does not get files that look like keys or passwords. Lost the phone? Phone, Remove in the window.

## Files to keep to yourself

`state\` (chat, notes, phone keys, the certificate), `logs\` (what agents printed), `phone\signing\` (the key of your app), `lanes.json`,
`projects.json`, `permissions\`. `.gitignore` leaves them out; check before you publish a fork.

## Reporting a problem

Please use GitHub's private vulnerability reporting on this repository instead of a public issue. This is a spare-time project, so there is
no promise about how fast an answer comes.
