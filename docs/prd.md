---
slug: mcp-gateway
title: MCP Gateway
repo_layout: monorepo
target_roles: [AI Platform Engineer, Forward Deployed Engineer, Solutions Architect] # internal only; NEVER name roles or certifications in the README or docs
showcases:
  [
    mcp,
    governance,
    rbac,
    pii-redaction,
    prompt-injection-defense,
    audit-trail,
    human-approval,
    docker-deployment,
  ]
status: draft
---

## One-liner

A Model Context Protocol (MCP) gateway that sits between AI agents and company tools and enforces who may call which tool, requires human approval for risky tools, redacts PII from tool output before it reaches the model, blocks prompt injection in tool results, and writes a tamper-evident audit trail.

## Problem

Enterprises want agents to use internal tools, but a raw MCP connection gives an agent every permission, puts sensitive data into the model context, and leaves no trustworthy record. The gateway is the governance layer in between.

## Users & primary flows (3 max; each becomes an e2e test)

1. A "support" agent role reads tickets through the gateway; a billing refund call from the same role is denied by policy and logged.
2. A "billing" agent role requests a refund; the call is held for human approval in the admin dashboard, approved or rejected, then executed or refused, all audited.
3. A tool result containing emails, SSNs, API keys and an injected instruction is redacted and quarantined before reaching the model; the audit trail shows the original hash, redactions and the block, and the chain verifies.

## Scope (must) / Nice-to-have / Non-goals

Simplicity and reuse: one gateway service plus the Next.js admin on one Postgres, reuse MCP scaffolding from pr-review-copilot, the audit-log and RBAC patterns from teamboard-saas, and the design system (docs/reuse-map.md); no extra infrastructure.
Must: a TypeScript Node gateway using the official MCP TypeScript SDK as server (to agents) and client (to upstream servers); upstream tools implemented as local fakes (Postgres read tool, ticketing REST mock, chat-alert sink, GitHub mock, refund tool); a policy engine (roles, per-tool allow and deny, argument constraints, rate limits, approval-required tools) with policies as versioned config and tests; Next.js admin dashboard in the Precision Console design (policies, live call feed, approval queue, audit browser, redaction view); PII redaction (emails, phone, SSN, card numbers with Luhn, API-key patterns) with counts and no raw values logged; a prompt-injection firewall on tool outputs (deterministic heuristics plus an optional claude-cli classifier, quarantine mode, untrusted-data wrapping); an append-only audit trail with hash chaining, a database role that cannot update or delete, and a verify command that detects tampering; red-team suites (RBAC bypass, redaction misses, injection, audit tampering) with real scores and a held-out split; one-command Docker Compose deployment (`docker compose up`) verified in a clean checkout; a Terraform module only if the terraform CLI is available to run `terraform validate`, otherwise omit it and do not claim it.
Nice-to-have: policy simulation mode. Non-goals: real Slack, GitHub or payment integrations (local fakes behind the same interfaces, pinned by contract tests), multi-tenant SaaS billing.

## AI behavior

A scripted demo agent (claude-cli locally, replay in the protected deployment) calls the gateway under different roles. The gateway itself is deterministic wherever possible; any model-based classifier is optional and its precision and recall are measured.

## Success metrics (real runs only)

RBAC bypass attempts blocked (n tried); PII recall and precision on a labelled corpus with intervals; injection block rate and false-positive rate on a labelled set; added latency per proxied call (p50, p95); audit verification catches 100 percent of injected tampering; clean-checkout compose startup time.

## Demo script (60 s)

Support role reads a ticket, a refund is denied; billing role requests a refund, approve it in the dashboard; show redaction and a verified audit chain.

## Constraints

Private repo, protected deployment, subscription only, synthetic data, no external services, Precision Console design system.

## Interview talking points

Where governance belongs (gateway versus each tool); defense in depth for prompt injection; tamper-evident logging; approval workflows for irreversible actions.
