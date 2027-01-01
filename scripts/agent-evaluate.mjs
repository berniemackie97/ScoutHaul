#!/usr/bin/env node
/**
 * Zero-API-cost external agent CLI bridge for HaulScout inventory evaluation.
 *
 * Lets any local subscription-backed agent (Claude Code, Codex, Gemini CLI, T3 Code, Grok, etc.)
 * run vetted evaluations, export focused workflow briefs, and stage or apply validated proposals
 * without paying for per-token AI API keys inside the web app.
 *
 * Environment variables:
 *   HAULSCOUT_API_URL      Base API URL (default: http://localhost:5080)
 *   HAULSCOUT_AGENT_TOKEN  Paired Sync Agent device token (uses /api/sync/agent/evaluation*)
 *   HAULSCOUT_BEARER_TOKEN Optional Supabase JWT (uses /api/inventory/evaluation*)
 *
 * Usage:
 *   node scripts/agent-evaluate.mjs refresh
 *   node scripts/agent-evaluate.mjs export [--focus full-audit|aged-pricing|copy-seo|cross-post] [--min-age 0] [--out brief.txt] [--json]
 *   node scripts/agent-evaluate.mjs stage proposals.json [--dry-run] [--source "Claude"]
 *   node scripts/agent-evaluate.mjs apply proposals.json [--dry-run] [--source "Claude"]
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const command = args[0];

const apiBase = (process.env.HAULSCOUT_API_URL || "http://localhost:5080").replace(/\/+$/, "");
const agentToken = process.env.HAULSCOUT_AGENT_TOKEN;
const bearerToken = process.env.HAULSCOUT_BEARER_TOKEN;

function flagValue(name, fallback = null) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

function authHeaders() {
  if (agentToken) {
    return { Authorization: `Bearer ${agentToken}` };
  }
  if (bearerToken) {
    return { Authorization: `Bearer ${bearerToken}` };
  }
  console.error("Set HAULSCOUT_AGENT_TOKEN (paired sync device token) or HAULSCOUT_BEARER_TOKEN.");
  process.exit(2);
}

const evalBase = agentToken ? `${apiBase}/api/sync/agent/evaluation` : `${apiBase}/api/inventory/evaluation`;

async function runRefresh() {
  const res = await fetch(`${evalBase}/refresh`, {
    method: "POST",
    headers: { Accept: "application/json", ...authHeaders() },
  });
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${await res.text()}`);
    process.exit(1);
  }
  console.log(JSON.stringify(await res.json(), null, 2));
}

async function runExport() {
  const minAge = Number(flagValue("--min-age", "0"));
  const maxItems = Number(flagValue("--max-items", "100"));
  const focus = flagValue("--focus", "full-audit");
  const asJson = args.includes("--json");
  const outPath = flagValue("--out");

  const url = asJson
    ? `${evalBase}?minAgeDays=${encodeURIComponent(minAge)}&maxItems=${encodeURIComponent(maxItems)}`
    : `${evalBase}/prompt?focus=${encodeURIComponent(focus)}&minAgeDays=${encodeURIComponent(minAge)}`;
  const res = await fetch(url, { headers: { Accept: "application/json", ...authHeaders() } });
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${await res.text()}`);
    process.exit(1);
  }

  const data = await res.json();
  const output = asJson ? JSON.stringify(data, null, 2) : data.prompt;
  if (outPath) {
    writeFileSync(outPath, output, "utf8");
    const count = asJson ? (data.items?.length ?? 0) : (data.itemCount ?? 0);
    console.log(`Wrote ${asJson ? "evaluation JSON" : `workflow brief (${focus})`} (${count} items) to ${outPath}`);
  } else {
    console.log(output);
  }
}

async function runSubmit(stageForReview) {
  const file = args[1];
  if (!file) {
    console.error(`Usage: node scripts/agent-evaluate.mjs ${stageForReview ? "stage" : "apply"} <proposals.json> [--dry-run] [--source Name]`);
    process.exit(2);
  }

  const dryRun = args.includes("--dry-run");
  const raw = readFileSync(file, "utf8").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(raw);
  const proposals = Array.isArray(parsed) ? parsed : parsed.proposals;
  const sourceAgent = flagValue("--source", parsed.sourceAgent || "CLI Agent");

  if (!Array.isArray(proposals) || proposals.length === 0) {
    console.error('Input JSON must be an array of proposals or {"proposals": [...]}.');
    process.exit(2);
  }

  const res = await fetch(`${evalBase}/proposals`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...authHeaders() },
    body: JSON.stringify({ proposals, sourceAgent, dryRun, stageForReview }),
  });
  if (!res.ok) {
    console.error(`HTTP ${res.status}: ${await res.text()}`);
    process.exit(1);
  }

  console.log(JSON.stringify(await res.json(), null, 2));
}

if (command === "refresh") {
  await runRefresh();
} else if (command === "export") {
  await runExport();
} else if (command === "stage") {
  await runSubmit(true);
} else if (command === "apply") {
  await runSubmit(false);
} else {
  console.log("Usage:");
  console.log("  node scripts/agent-evaluate.mjs refresh");
  console.log("  node scripts/agent-evaluate.mjs export [--focus full-audit|aged-pricing|copy-seo|cross-post] [--min-age 0] [--out brief.txt] [--json]");
  console.log("  node scripts/agent-evaluate.mjs stage <proposals.json> [--dry-run] [--source Claude]");
  console.log("  node scripts/agent-evaluate.mjs apply <proposals.json> [--dry-run] [--source Claude]");
  process.exit(2);
}
