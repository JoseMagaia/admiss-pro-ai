#!/usr/bin/env node
// Build and serve the app locally against the env in .env / .env.local.
// Nitro's default production preset targets Cloudflare Workers, which cannot run
// under `vite preview`, so build a Node server for local preview instead.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function readFlag(name) {
  const eq = args.find((arg) => arg.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith("-")) {
    return args[index + 1];
  }
  return undefined;
}

const host = readFlag("--host") ?? process.env.HOST ?? process.env.NITRO_HOST ?? "127.0.0.1";
const port = readFlag("--port") ?? process.env.PORT ?? process.env.NITRO_PORT ?? "4173";
const skipBuild = args.includes("--skipBuild") || args.includes("--skip-build") || process.env.PREVIEW_SKIP_BUILD === "1";

const node = process.execPath;
const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");

// Filter out our custom flags so they don't get passed to Vite
const viteArgs = args.filter((a) => !["--host", "--port", "--skipBuild", "--skip-build"].includes(a));

if (!skipBuild) {
  console.log("[preview] Building production bundle for Node...");
  const build = spawnSync(node, [viteBin, "build", ...viteArgs], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, NITRO_PRESET: "node-server" },
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const serverEntry = path.join(root, ".output", "server", "index.mjs");
if (!existsSync(serverEntry)) {
  console.error("[preview] Missing .output/server/index.mjs. Run without --skip-build first.");
  process.exit(1);
}

// Node loads these in order, so .env.local overrides .env. Existing process env wins.
const envFiles = [".env", ".env.local"]
  .map((file) => path.join(root, file))
  .filter((file) => existsSync(file))
  .flatMap((file) => [`--env-file=${file}`]);

console.log(`[preview] Serving http://${host}:${port}`);
const server = spawnSync(node, [...envFiles, serverEntry], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: String(port),
    HOST: host,
    NITRO_PORT: String(port),
    NITRO_HOST: host,
  },
});
process.exit(server.status ?? 1);
