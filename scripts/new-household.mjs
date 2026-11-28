// Make a new household and print its private link.
//   node scripts/new-household.mjs "Cook family" https://cookbook.example.workers.dev
//   node scripts/new-household.mjs "Test" http://localhost:8787 --local
// Only a hash of the key is stored, so save the link: it can't be shown again.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

const [name, baseUrl, flag] = process.argv.slice(2);
if (!name || !baseUrl) {
  console.error('Usage: node scripts/new-household.mjs "Name" https://your-app-url [--local]');
  process.exit(1);
}
const key = randomBytes(18).toString("base64url");
const hash = createHash("sha256").update(key).digest("hex");
const safeName = name.replace(/'/g, "''");
const where = flag === "--local" ? "--local" : "--remote";
// The SQL goes in a file: on Windows, npx runs through cmd.exe, which would split a --command on spaces.
const dir = mkdtempSync(join(tmpdir(), "cookbook-"));
const sqlFile = join(dir, "household.sql");
writeFileSync(sqlFile, `INSERT INTO households (name, key_hash) VALUES ('${safeName}', '${hash}');\n`);
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "cookbook", where, "--yes", `--file=${sqlFile}`], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\nPrivate link for ${name}:\n${baseUrl.replace(/\/$/, "")}/?k=${key}\n`);
