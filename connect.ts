// "Connect an agent": the MCP configuration that lets a coding agent working in
// the open folder start `comonad-mcp` (see "Annotations over MCP" in the
// README). The app only shows it and copies it; it never writes the file.

import path from "path";

export interface AgentConfig {
  /** Where the snippet goes: `.mcp.json` at the top of the folder, read by Claude Code and other agents. */
  file: string;
  /** The file's content. */
  snippet: string;
}

/**
 * The MCP configuration for the folder at absolute path `folder`. `dataDir`
 * is given when the app's store is not in its usual data directory, so that
 * the server reads the same store.
 */
export function agentConfig(folder: string, dataDir: string | null = null): AgentConfig {
  const server: { command: string; args?: string[] } = { command: "comonad-mcp" };
  if (dataDir) server.args = ["--data-dir", dataDir];
  return {
    file: path.join(folder, ".mcp.json"),
    snippet: JSON.stringify({ mcpServers: { comonad: server } }, null, 2) + "\n",
  };
}
