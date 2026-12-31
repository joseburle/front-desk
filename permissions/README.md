# Commands a specialist may run while access is limited

One file per project, named after the project's folder: `my-website.json`. It is in Claude Code's own settings format and only
counts for specialists with `"rules": true` in `lanes.json` (Claude Code). Without a file, the specialist can edit files in its
folder and nothing else. The files stay here, outside your projects, so that no agent can widen its own rules. Git ignores them.

```json
{
  "permissions": {
    "allow": ["PowerShell(npm test)", "PowerShell(npm run build)"],
    "deny": ["PowerShell(git push *)"]
  }
}
```
