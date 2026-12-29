// Offline integration checks. Only the pinned Python checker runs as a child process.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeWorld } from "../connect.mjs";
import { keyOf, markerLine, sha } from "../../freeze/freeze.mjs";
import { makeJoin } from "../../join/join.mjs";

const binding = { name: "Fixture", account: "fixture" };
const unexpected = [];
async function offline(program, args) {
  const command = [program, ...args].join(" ");
  if (command === "gh api user --jq .login") return { status: 0, stdout: binding.account };
  if (command === "git config user.name") return { status: 0, stdout: binding.name };
  if (/^gh api repos\/fixture\/sample\/issues\/\d+\/comments\?per_page=100&page=1$/.test(command)) {
    return { status: 0, stdout: "[]" };
  }
  if (/^gh api repos\/fixture\/sample\/issues\/\d+$/.test(command)) return { status: 0, stdout: "{}" };
  unexpected.push(program);
  throw new Error("Unexpected external command in offline fixture");
}

// Exercise the prefix detector with generated test data. Never print the value.
const probe = "ghp_" + "Q".repeat(36);
const cases = [
  ["token in body", { text: probe }, probe, "token"],
  ["token in origin", { caller: probe }, probe, "metadata-blocked"],
  ["literal in body", { text: "About Plumtree" }, "Plumtree", "private-term"],
  ["pattern in body", { text: "About qx123z" }, "qx123z", "private-term"],
  ["literal in origin", { intent: "Plumtree" }, "Plumtree", "metadata-blocked"],
];

const root = fs.mkdtempSync(path.join(os.tmpdir(), "publisher-test-"));
try {
  const profiles = path.join(root, ".cadence", "publisher", "profiles");
  fs.mkdirSync(profiles, { recursive: true });
  fs.copyFileSync(new URL("../github.json", import.meta.url), path.join(profiles, "github.json"));
  const termsFile = path.join(root, "terms.yaml");
  fs.writeFileSync(termsFile, JSON.stringify({
    schema: "cadence-private-terms-v1",
    terms: [{ id: "literal", term: "Plumtree" }, { id: "pattern", term: "qx[0-9]{3}z", regex: true }],
  }));
  const sources = path.join(root, "sources");
  fs.mkdirSync(sources);
  const options = { root, sources, binding, mode: "dry", termsFile, run: offline };
  await assert.rejects(
    makeWorld({ ...options, state: path.join(root, "mismatch"), binding: { ...binding, account: "other" } }),
    { code: "world-refused", check: "K4" },
  );

  async function fixture(id, input) {
    const state = path.join(root, `state-${id}`);
    const request_id = `try-${id}`;
    const operation = "comment";
    const target = { platform: "github", place: "fixture/sample", object: `issue ${id}` };
    const key = keyOf({ request_id, operation, target });
    const body = `${input.text ?? "Plain text."}\n\n${markerLine(key)}\n`;
    const file = `body-${id}.md`;
    fs.writeFileSync(path.join(root, file), body);
    const source = `approval-${id}.json`;
    fs.writeFileSync(path.join(sources, source), JSON.stringify({
      sender: "Gardener", withdrawn: false,
      line: `may comment ${target.place} ${target.object} at ${sha(body)}`,
    }));
    const order = {
      request_id, operation, target, content: [{ name: "body", path: file, sha256: sha(body) }],
      authorising: { source }, expected_sender: "Gardener", proving: true,
      origin: { caller: input.caller ?? "Gardener", executor: "publisher", intent: input.intent ?? "comment" },
    };
    const env = await makeWorld({ ...options, state });
    const join = await makeJoin(env);
    await join.start();
    const write = () => join.write(order, "# Callback: resume Fixture, offline check");
    return { state, env, write };
  }

  for (const [index, [name, input, value, code]] of cases.entries()) {
    const { state, env, write } = await fixture(index + 1, input);
    const result = await write();
    assert.equal(result.status, "stopped", name);
    assert.equal(result.cause?.code, code, name);
    assert.equal(env.dry.comments.length, 0, name);
    for (const file of ["trail.jsonl", "chat.jsonl", "questions.jsonl"]) {
      const entry = path.join(state, file);
      if (fs.existsSync(entry)) assert.ok(!fs.readFileSync(entry, "utf8").includes(value), name);
    }
    console.log(`PASS ${name} (${code})`);
  }

  const clean = await fixture(cases.length + 1, {});
  const first = await clean.write();
  assert.equal(first.status, "completed");
  assert.equal((await clean.write()).status, "already-done");
  assert.equal(clean.env.dry.comments.length, 1);
  assert.equal(fs.readFileSync(path.join(clean.state, "trail.jsonl"), "utf8").trim().split("\n").length, 1);
  fs.unlinkSync(termsFile);
  assert.equal(clean.env.contentGate({ content: [{ name: "body", text: "Plain text." }] }).status, "blocked");
  assert.equal(unexpected.length, 0);
  console.log("PASS identity mismatch, dry readback, duplicate prevention and missing terms");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
