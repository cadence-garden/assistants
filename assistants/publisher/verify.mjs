// Check this portable distribution without making network requests or writing files.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const guard = new URL("../../packages/assistant-base/toolshed/payload/skills/publisher/publication-execute/scripts/egress_check.py", import.meta.url);
const expectedGuard = "df8ab58b40201b0e4fc73313f2115ab095e2f526fad21b7dab8d8761e4120b86";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const files = new Map();

function scan(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      scan(file);
    } else if (entry.isFile()) {
      const key = path.relative(root, file).split(path.sep).join("/");
      if (key !== "integrity.json") files.set(key, hash(fs.readFileSync(file)));
    } else {
      throw new Error("Unexpected link or non-regular file");
    }
  }
}

async function verify() {
  scan(root);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "integrity.json"), "utf8"));
  if (manifest.format !== "publisher-portable-v1" || !manifest.files || Object.keys(manifest.files).length !== files.size) {
    throw new Error("Unexpected manifest or file count");
  }
  for (const [file, sum] of files) {
    if (manifest.files[file] !== sum) throw new Error("Changed or unlisted file");
  }
  const total = hash([...files.keys()].sort().map(file => file + ":" + files.get(file)).join("\n"));
  if (manifest.total !== total) throw new Error("Incorrect aggregate digest");
  if (!fs.lstatSync(guard).isFile() || hash(fs.readFileSync(guard)) !== expectedGuard) {
    throw new Error("Unexpected egress checker");
  }

  // Exercise the runtime's own digest checks as well as the portable manifest.
  const { loadUnits } = await import("./program/join/join.mjs");
  const units = await loadUnits();
  const profile = JSON.parse(fs.readFileSync(new URL("./program/connect/github.json", import.meta.url), "utf8"));
  units.profile.checkForm(profile, "github");
  if (profile.pairs.length !== 1 || profile.pairs[0].operation !== "comment" ||
      profile.pairs[0].way !== "gh" || profile.pairs[0].state !== "unproven" || profile.pairs[0].proven_by !== null) {
    throw new Error("Unexpected provider profile");
  }
  console.log(`Publisher portable integrity OK (${files.size} files, pinned checker, runtime imports and profile) ${total}`);
}

try {
  await verify();
} catch (error) {
  console.error("Publisher integrity failed.", error.code ?? (error.constructor === Error ? error.message : "Invalid data"));
  process.exitCode = 1;
}
