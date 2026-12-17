# AARN Discovery for n8n

Discover AARN's five public-web services and inspect unsigned x402 quotes. This is a discovery-only community node; it does not pay, sign, deliver paid data, access wallets or store credentials. Verification for n8n Cloud is pending.

## Installation

Once published, use `n8n-nodes-aarn-discovery` in Settings → Community Nodes on self-hosted n8n. Cloud installation is available only if n8n verifies the package and enables it in the verified catalog. No credentials or API key are needed for discovery.

## Operations

- **Get Catalog** — lists currently advertised live offerings.
- **Get Unpaid Quote** — select one offering and provide its canonical JSON request body.

| Offering | Example request body |
| --- | --- |
| Web Read | `{"url":"https://example.com"}` |
| Web Content Extraction | `{"urls":["https://example.com"]}` |
| Web Search | `{"query":"public web research","max_results":3}` |
| Web Extract JSON | `{"url":"https://example.com","schema":{"type":"object","additionalProperties":false,"properties":{"title":{"type":["string","null"]}},"required":["title"]}}` |
| Web Research | `{"query":"public web research","instructions":"Summarize evidence","max_sources":3}` |

Use one input item and turn off Retry On Fail. Import the [example workflow](examples/catalog-and-quote.json) or create a Manual Trigger followed by AARN Discovery. The node only contacts canonical AARN HTTPS endpoints through n8n's HTTP helper, without redirects or payment headers. Input is sent to the AARN API; do not include sensitive data, credentials or payment signatures.

## Output

The result is CATALOG_UNPAID, PREVIEW_UNPAID or HOLD_UNPAID. Every result has payment_authorized, delivery and settlement set to false. Quote payee and amount are informational, not authorization to pay. For a paid service, use a separately qualified buyer-controlled client with explicit authorization and spending limits. AARN Discovery is not a payment node. Do not copy wallet secrets into workflows.

Documentation: https://aarn.space/get-started/  
Buyer contract: https://api.aarn.space/.well-known/aarn-buyer.json  
Support: hello@aarn.space

## Development

Node.js 24.16.0 and npm. Run `npm install --ignore-scripts`, `npm run build`, `npm run lint`, and `node --test qualification.test.cjs`. Qualification includes the official local n8n package scanner and a real isolated HTTPS test on n8n 2.50.14. No production traffic or signing authority is required. Public release uses a manually dispatched GitHub Actions workflow with npm OIDC and provenance. This package has no external runtime dependencies.

MIT license. No claim of n8n affiliation, verified status or buyer adoption.
