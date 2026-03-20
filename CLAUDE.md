# CLAUDE.md

## Tools

You have access to **Claude in Chrome** browser automation tools (mcp__claude-in-chrome__*). These are MCP tools that must be loaded before use via ToolSearch. Use them for any task that requires browsing the web, reading web pages, filling forms, or interacting with browser tabs.

To use a Chrome tool:
1. First call `ToolSearch` with `select:mcp__claude-in-chrome__<tool_name>` to load it
2. Then call the tool

Always start a browser session by loading and calling `mcp__claude-in-chrome__tabs_context_mcp` to see existing tabs before creating new ones.
