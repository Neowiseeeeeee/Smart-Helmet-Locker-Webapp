import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const frontendBuildDir = path.resolve(projectRoot, "client", "public");
const serverPublicDir = path.resolve(projectRoot, "server", "public");

if (!fs.existsSync(frontendBuildDir)) {
  console.error(`[build] Frontend build directory not found: ${frontendBuildDir}`);
  process.exit(1);
}

fs.rmSync(serverPublicDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(serverPublicDir), { recursive: true });
fs.cpSync(frontendBuildDir, serverPublicDir, { recursive: true });

console.log(`[build] Copied frontend build to ${serverPublicDir}`);
