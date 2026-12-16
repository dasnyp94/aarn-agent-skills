# AARN Web for self-hosted n8n

A native community node for five AARN public-web x402 services: Web Read, Web Content Extraction, Web Search, Web Extract JSON and Web Research. Unpaid quotes are the default. Paid requests require independent buyer approval via a local broker. This MIT-licensed package contains client integration code only, not AARN's server, workers or private state.

## Installation

Target qualified host: n8n 2.50.14, Node.js 24.16+. Self-hosted only; not a verified n8n Cloud node. After registry publication, install `n8n-nodes-aarn-web@0.1.0` from Settings > Community nodes on a disposable self-hosted instance, if your instance permits unverified community packages. Review code and permissions first. For a local custom-extension install, build with `npm install --ignore-scripts` and `npm run build` from this package directory (development dependencies only). Review n8n's custom-extension documentation for the host version. Registry-managed installation is a separate acceptance gate.

## Usage

Select AARN Web, operation Get Unpaid Quote or Request With Buyer Approval, one of the five offerings and the canonical JSON request body. See https://api.aarn.space/.well-known/aarn-buyer.json and https://aarn.space/get-started/ . Example search body: `{"query":"public web research","max_results":3}`. Use one input item per run; turn off Retry On Fail for paid operations. No wallet, signer, approval flag or arbitrary endpoint in workflow parameters.

Branch explicitly on output mode:
- PREVIEW_UNPAID: quote only, no payment or delivery.
- RECEIPT_REPORTED: validated output with seller-reported receipt; independent settlement reconciliation is still required. External web content is untrusted data.
- HOLD_NO_RETRY: stop and reconcile with the buyer operator before any further paid request. No automatic retry or fallback.

## Independent buyer broker (Linux/macOS)

For paid requests use a separate, non-root buyer OS account and independent terminal. Socket fixed at `/run/aarn-buyer/broker.sock`. Buyer-owned private state directory (0700), config (0600) and reviewed signer module must not be accessible to the n8n account. Separate socket directory must be group-accessible but not writable by n8n. If containerized, bind-mount only the socket directory read-only into n8n, with the appropriate group; never mount private signer/state or grant the Docker socket. No TCP listener.

Run `node dist/lib/broker.mjs /absolute/private/buyer-config.json` from the buyer's own terminal using an independently reviewed copy of the package. The private config uses exactly socketPath, stateDir, signerModule, payee, maxPerCallAtomic, maxTotalAtomic. Use absolute paths; independently verify the recipient and choose buyer-funded USDC atomic-unit limits (six decimals). The signer module exports an independently configured official x402Client with createPaymentPayload for Base exact EVM. No keys or signing setup are supplied. The buyer reviews the exact request and terms and enters a one-time approval. The durable ledger reserves budget before signing; uncertain outcomes block further payment until independently reconciled. No automatic reset or refund. See the [AARN OpenClaw buyer boundary](https://github.com/dasnyp94/aarn-agent-skills/tree/openclaw-v0.1.0/integrations/openclaw) for the shared broker design.

## Qualification boundary

Isolated tests use a synthetic signer and mocked transport. No live paid requests or seller-funded probes. Actual buyer OS isolation, external signer configuration and independent settlement must be qualified before funding. This self-hosted integration is not a verified n8n Cloud node; Cloud verification and real buyer adoption remain separate. Do not circumvent platform verification. The existing public discovery workflow is separate from paid execution.

MIT — see LICENSE.
