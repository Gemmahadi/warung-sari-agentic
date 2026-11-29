# Warung Sari — Agentic Warung

A small Indonesian eatery (*warung makan*) published as an **open agentic
website** for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/)
(Cognizant × Devpost, Nov 2026 – Jan 2027).

Visitors — or their agents — can ask about the menu, get vegetarian / spice /
budget answers grounded in the real menu, fill the real cart, and prepare a
**demo** order. A delivery-partner network (**Antar**, the neighbourhood
courier) is loaded as a peer, with the visitor's consent, and runs in the
visitor's browser on the visitor's router.

## Why a warung?

Small food businesses cannot afford their own agent team — but they can
publish one. This project shows the smallest possible version of that: a
one-page warung whose menu, prices, and stock are the same data the website,
the agent, and any visiting agent all read. If the dish is out of stock
(Bakso is, today), the agent says so instead of inventing an answer. That
grounding — not the chatbot — is the point.

## Live site

**https://gemmahadi.github.io/warung-sari-agentic/** — public GitHub Pages deployment (repo: https://github.com/Gemmahadi/warung-sari-agentic).

## Run it locally

Static site, no build step, no backend, no dependencies:

```bash
python3 -m http.server 8000
# open http://localhost:8000/
```

Deploy anywhere static: GitHub Pages (this repo's root), Netlify, any HTTPS
host. Production deployments must use HTTPS; loopback HTTP is fine locally.

## What is published (the conformance bundle)

| File | What it is |
| --- | --- |
| `agent-manifest.json` | Index of networks, front agent, site actions, peer policy, router/BYOK metadata |
| `warung.network.json` | Resolved agent network (JSON): front agent **Sari**, menu specialist, order specialist, peer ref `antar` |
| `links.json` | Peer bindings: `warung.antar` → `./antar/antar` |
| `agent-mcp.json` | No public MCP server (static hosting); runtime still supports MCP with consent |
| `agent.js` | Browser runtime (written from scratch for this project, following the spec) |
| `app.js` | Site state: menu, cart, demo checkout — the same state the agent reads |
| `antar/` | Peer site: its own `agent-manifest.json` + `antar.network.json` (courier tariff) |
| `checker.html` | **Manifest Checker** — community tool: paste any agentic site URL, get a pass/fail report on its public bundle |
| `.well-known/agent-card.json` | Optional A2A discovery card |

Spec: Worldwide Agentic Web **MVP Profile 0.3** (18 Nov 2026). The challenge
rules pin the spec *as of the start of the Submission Period* (11 Nov 2026),
which is MVP Profile 0.2 (commit
`fd872b9221aeb8ff762b75a5badbf84b23c133cc` in
`cognizant-ai-labs/agentic-web`). The publication contract used here —
manifest, resolved network JSON, links, browser runtime, BYOK, consent,
fail-closed validation — is the same in both revisions; this is recorded in
`agent-manifest.json` (`site.spec_pinned`).

## How the agent works

- **Default mode: local, no key.** A deterministic responder grounds every
  answer in live site state and calls the same registered site actions as
  the LLM path. No model call happens, nothing leaves the browser.
- **LLM mode: BYOK (optional).** The visitor picks an OpenAI-compatible
  router (OpenRouter, Mozilla Otari, or custom), model, and key in the
  settings panel. The key is stored in origin-scoped `localStorage` and
  sent **only** to the selected router — never to this site, to a peer, or
  inside prompts, manifests, or tool arguments. The visitor can delete the
  stored profile at any time.
- **Site actions** (`website_get_menu`, `website_search_menu`,
  `website_get_cart`, `website_add_to_cart`, `website_set_cart_quantity`,
  `website_checkout_demo_order`, `website_get_order_status`) are declared
  in the manifest with JSON Schemas and effect (`read` / `draft` /
  `commit`). Arguments are validated; the commit action (demo checkout)
  opens a confirmation dialog owned by the runtime, not the model, while
  reversible draft edits to the cart run immediately and stay visible.
- **Peers:** the runtime resolves `antar` via `links.json`, asks the
  visitor for consent (per origin, per session), fetches the peer manifest,
  requires an **exact** network-name match, validates the peer network, and
  runs it in the caller's browser with the caller's router and limits. The
  peer never receives the visitor's key and cannot change the router.
- **Limits:** max 10 tool calls, 12 turns, delegation depth 3, 90 s timeout.
  Invalid networks, unknown tools, denied origins, and over-budget runs fail
  closed with a visible error — never a made-up answer.
- **Checkout is always a demo:** no payment is collected, no food is really
  ordered, stock is not decremented.

## Verify it

```bash
node scripts/check-conformance.mjs   # validates manifest, networks, links, refs
```

Or open `checker.html` in the browser and run "Check this site". The demo
script for a manual pass is in `docs/DEMO-SCRIPT.md` (in the submission
folder, not the site).

## AI disclosure (honest)

- The site's **code and copy were written with AI assistance** (Muse, an AI
  coding agent, working from the spec and the official rules) and reviewed by
  the entrant. The **agent runtime was written from scratch** for this
  project; it is not a copy of the reference runtime.
- The **demo video is NOT AI-generated**: it is narrated by the entrant
  (Adi) himself, as the rules require, with screen footage of the site
  running in a browser.
- No AI-generated images, music, or voices are used anywhere on the site.
  Menu and copy are original text for this project.

## License

MIT — see `LICENSE`. Built by GEMMA WORKS (Adi).
