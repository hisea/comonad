// "Connect an agent": the MCP configuration that lets a coding agent working in
// the open folder start `comonad-mcp` (see "Annotations over MCP" in the
// README). The app only shows it and copies it; it never writes the file.
// The server reads the app's store in the app's data directory, which is its
// own default, so the configuration names no directory.

import path from "path";

export interface AgentConfig {
  /** Where the snippet goes: `.mcp.json` at the top of the folder, read by Claude Code and other agents. */
  file: string;
  /** The file's content. */
  snippet: string;
}

/** The MCP configuration for the folder at absolute path `folder`. */
export function agentConfig(folder: string): AgentConfig {
  return {
    file: path.join(folder, ".mcp.json"),
    snippet: JSON.stringify({ mcpServers: { comonad: { command: "comonad-mcp" } } }, null, 2) + "\n",
  };
}
