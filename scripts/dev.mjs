#!/usr/bin/env node
/**
 * One-command launcher: npm run dev
 * Auto-creates .env from .env.example if absent, starts simulator + app server.
 */
import { spawn } from "node:child_process";
import { existsSync, copyFileSync } from "node:fs";

if (!existsSync(".env")) {
  copyFileSync(".env.example", ".env");
  console.log("[dev] Created .env from .env.example (local simulator mode).");
}

const sim = spawn(process.execPath, ["mock/banglalink-simulator.mjs"], { stdio: "inherit" });
const app = spawn(process.execPath, ["src/server.js"], { stdio: "inherit" });

const stop = () => { sim.kill(); app.kill(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
