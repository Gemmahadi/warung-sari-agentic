// check-conformance.mjs — static conformance self-check for Warung Sari.
// No dependencies. Run:  node scripts/check-conformance.mjs
// Validates: manifest shape, every network definition it points to,
// links.json bindings, tool-reference resolution, and peer manifests.
// Exits non-zero on any failure. Does NOT fetch anything: it reads the
// files in this repo, so it runs offline.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
let passes = 0;
const ok = (c, msg) => { console.log(`${c ? "PASS" : "FAIL"}  ${msg}`); c ? passes++ : failures++; };
const load = (rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));

const man = load("agent-manifest.json");
ok(Array.isArray(man.networks) && man.networks.length >= 1, "manifest lists >=1 network");
ok(typeof man.peer_policy === "string", `manifest peer_policy = ${man.peer_policy}`);
ok(Array.isArray(man.actions) && man.actions.length >= 5, `manifest declares ${man.actions?.length || 0} site actions`);
ok(man.router?.byok?.providers?.length >= 2, "manifest declares BYOK providers");

const links = load(man.links || "links.json");
ok(links.version === 1, "links.json version 1");

const actionNames = new Set(man.actions.map((a) => a.name));

function checkNetwork(net, label, peerMap, extraActions) {
  const errs = [];
  if (!net.metadata?.name) errs.push("metadata.name missing");
  if (!net.metadata?.front_man) errs.push("metadata.front_man missing");
  const names = new Set((net.tools || []).map((t) => t.name));
  if (names.size !== (net.tools || []).length) errs.push("duplicate agent/tool names");
  if (!names.has(net.metadata?.front_man)) errs.push(`front_man '${net.metadata?.front_man}' missing`);
  for (const t of net.tools || []) {
    for (const ref of t.tools || []) {
      if (typeof ref === "string") {
        const known = names.has(ref) || actionNames.has(ref) || (extraActions && extraActions.has(ref)) || Object.prototype.hasOwnProperty.call(peerMap || {}, ref);
        if (!known) errs.push(`${t.name}: unresolvable ref '${ref}'`);
      } else if (ref?.url && !/^https?:\/\//.test(ref.url)) {
        errs.push(`${t.name}: non-http(s) MCP url`);
      }
    }
  }
  ok(errs.length === 0, `${label}: ${errs.length ? errs.join("; ") : "valid (names unique, front agent exists, all refs resolve)"}`);
  return errs.length === 0;
}

for (const n of man.networks) {
  ok(n.name && n.front_man && n.hocon, `manifest network '${n.name}' complete`);
  const net = load(n.hocon);
  checkNetwork(net, `network '${n.name}'`, links.networks?.[n.name] || {});
}

// Peer: resolve links.json binding ./antar/antar -> base ./antar/, manifest there.
const peerBinding = links.networks?.warung?.antar;
ok(typeof peerBinding === "string", `links.json binds warung.antar = ${peerBinding}`);
if (peerBinding) {
  const parts = peerBinding.replace(/^\.\//, "").split("/");
  parts.pop(); // network name
  const peerBase = parts.join("/");
  ok(existsSync(path.join(root, peerBase, "agent-manifest.json")), `peer manifest exists at ${peerBase}/agent-manifest.json`);
  const pman = load(path.join(peerBase, "agent-manifest.json").replace(/\\/g, "/"));
  const entry = (pman.networks || []).find((x) => x.name === "antar");
  ok(!!entry, "peer manifest lists network named exactly 'antar'");
  if (entry) {
    const pnet = load(path.join(peerBase, entry.hocon).replace(/\\/g, "/"));
    checkNetwork(pnet, "peer network 'antar'", {}, new Set(pman.actions.map((a) => a.name)));
  }
}

ok(existsSync(path.join(root, "agent.js")), "runtime file agent.js exists");
ok(existsSync(path.join(root, "index.html")), "interface index.html exists");
ok(existsSync(path.join(root, "agent-mcp.json")), "agent-mcp.json exists");

console.log(`\n${passes} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
