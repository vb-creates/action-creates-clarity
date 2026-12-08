const { spawn } = require("node:child_process");
const path = require("node:path");

// Node's built-in SQLite is still marked experimental. Hide that one warning
// in this process and in the workers Next spawns.
const flag = "--disable-warning=ExperimentalWarning";
const current = process.env.NODE_OPTIONS || "";
if (!current.includes(flag)) process.env.NODE_OPTIONS = `${current} ${flag}`.trim();

const [command, ...args] = process.argv.slice(2);
if (args.includes("--test")) process.env.NODE_ENV = "test";
const bins = {
  next: path.join(__dirname, "..", "node_modules", "next", "dist", "bin", "next"),
  tsx: path.join(__dirname, "..", "node_modules", "tsx", "dist", "cli.mjs"),
};
const bin = bins[command];
if (!bin) {
  console.error("Usage: node scripts/run.js <next|tsx> [args]");
  process.exit(1);
}

const child = spawn(process.execPath, [bin, ...args], { stdio: "inherit", env: process.env });
child.on("exit", (code) => process.exit(code == null ? 1 : code));
