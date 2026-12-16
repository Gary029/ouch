# ouch-mcp skill

An Agent Skill for coding agents (Claude Code, Cursor and other clients that load skills) that connect to Ouch over MCP. Before the agent edits code for a Jira work item, it asks Ouch who and what the change will hit. It stops on a `stop` verdict, asks for the named reviewer on `warn`, and builds on the current version of linked decisions.

## Install

1. Copy the `ouch-mcp` folder into your skills directory:
   - Claude Code: `~/.claude/skills/ouch-mcp` (all projects) or `.claude/skills/ouch-mcp` (one repo)
   - Other clients: the client's skills directory
2. Add the Ouch MCP server (see the Setup section in `SKILL.md`):

   ```sh
   claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed
   ```

3. A site admin must enable external MCP exposure for the Ouch app on your Atlassian site.

## Licence

MIT. See [LICENSE](../../LICENSE).
