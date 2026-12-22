#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { TopJournalClient } from "./api/client.js";
import { createTopJournalServer } from "./server.js";

function loadEnvFiles(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const projectEnv = path.resolve(currentDir, "..", ".env");
  if (fs.existsSync(projectEnv)) {
    dotenv.config({ path: projectEnv });
  }
  const cwdEnv = path.resolve(process.cwd(), ".env");
  if (cwdEnv !== projectEnv && fs.existsSync(cwdEnv)) {
    dotenv.config({ path: cwdEnv });
  }
}

async function main(): Promise<void> {
  loadEnvFiles();
  const config = loadConfig(process.env);
  const client = new TopJournalClient(config);
  const server = createTopJournalServer(client);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[top-journal-mcp] Server running on stdio");
}

main().catch((error) => {
  console.error("[top-journal-mcp] Fatal error:", error);
  process.exit(1);
});
