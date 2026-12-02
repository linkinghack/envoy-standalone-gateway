import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, "../dist");
const targetDir = path.resolve(here, "../../internal/console/ui");

if (!existsSync(distDir)) {
  throw new Error(`dist directory not found at ${distDir}; run vite build first`);
}

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });
cpSync(distDir, targetDir, { recursive: true });
console.log(`Synced embedded console assets -> ${targetDir}`);
