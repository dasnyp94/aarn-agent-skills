# AARN Agent Skills

Five reusable skills for bounded public-web tasks over x402. These skills explain when and how to select AARN services; they do not grant payment authority or contain a wallet.

| Skill | Task |
|---|---|
| aarn-web-read | Read one public HTML URL as Markdown or text |
| aarn-web-extraction | Extract readable content from 1–5 public URLs |
| aarn-web-search | Find up to five ranked public sources |
| aarn-web-extract-json | Extract up to six typed scalar fields |
| aarn-web-research | Research a question using up to five public sources |

## Install

Extract the release archive and copy the five skill folders into the skills directory supported by your agent. For a Codex-compatible project, use the project's .agents/skills directory. Review each SKILL.md before enabling. The skills are instructions, not executable plugins.

## Preview a request

Node.js 20+ (no npm dependencies). From the extracted archive, run:

```sh
printf '%s\n' '{"url":"https://example.com","output_format":"markdown","include_metadata":true,"include_links":false}' | node preview.mjs web_read:v1
```

The preview makes only unsigned discovery/challenge requests to the canonical AARN API. It returns an indicative quote, not page content or a settlement. No payment adapter is included. Paid execution requires an independently qualified buyer-controlled x402 client, explicit buyer authorization and enforced spending controls. Never supply wallet secrets to an AI agent. The live unsigned 402 challenge is authoritative; do not retry an uncertain paid outcome.

Docs: https://aarn.space/get-started/ . Buyer contract: https://api.aarn.space/.well-known/aarn-buyer.json . Public MCP discovery is not a paid execution interface. No claim of affiliation with or endorsement by any agent host.
