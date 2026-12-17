#!/usr/bin/env node
/**
 * Multi-provider Decision & Extraction Model Latency Benchmark
 *
 * Models covered:
 *   - Gemini:     gemini-decision-2
 *   - Jev:        jev-1.16.0 (TypeSafe System One)
 *   - Baseten:    joey-1, elephant-1, groundhog-1, mammoth-1, bison-1
 *   - Cloudflare: clef-2, clef-flash, clairic (extraction), clairic-flash (extraction)
 *
 * Measures end-to-end request-to-answer latency (total_ms, plus TTFB and
 * provider-reported server/container timing when available) across two
 * uncached context profiles:
 *   - tiny   (~60-90 state tokens; ~250-450 total input tokens incl. schema)
 *   - medium (~2,000-2,400 state tokens; ~2,300-2,800 total input tokens incl. schema)
 *
 * Maintains `log.txt` with accumulated spending on line 1 and append-only
 * per-request rows on lines 2+, matching `fast-llm-bench/log.txt`.
 *
 * Usage:
 *   node bench.mjs [--targets all|gemini|jev|baseten|cloudflare|decision|extraction|<id>] [--repeats 6] [--skip-probe] [--probe-only]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, ".env");
const LOG_PATH = path.join(__dirname, "log.txt");

// Dedicated keep-alive agents per provider so sockets stay warm across pacing delays
// without artificially penalizing providers spaced further apart.
const PROVIDER_AGENTS = {
  gemini: new https.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 2 }),
  jev: new https.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 2 }),
  baseten: new https.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 2 }),
  cloudflare: new https.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 2 }),
};

const PROVIDERS = {
  gemini: {
    name: "gemini",
    envKeys: ["GEMINI_API_KEY"],
    defaultDelayMs: 2500,
    buildRequest: (target, env, stateText) => ({
      url: "https://generativelanguage.googleapis.com/v1beta/decisions",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      body: {
        model: target.model,
        input: stateText,
        questions: DECISION_QUESTIONS,
      },
    }),
    parseResponse: (json, headers) => {
      const answers = json?.answers ?? {};
      const inputTokens = json?.usage?.total_input_tokens ?? json?.usage?.total_tokens ?? 0;
      const outputTokens = json?.usage?.total_output_tokens ?? 0;
      return {
        responseModel: null,
        requestId: headers["x-request-id"] || headers["x-goog-request-id"] || "",
        inputTokens,
        outputTokens,
        passes: null,
        serverMs: null,
        containerMs: null,
        answerCount: Object.keys(answers).length,
        truncated: false,
      };
    },
  },
  jev: {
    name: "jev",
    envKeys: ["JEV_API_KEY"],
    defaultDelayMs: 1500,
    buildRequest: (target, env, stateText) => ({
      url: "https://api.typesafe.ai/v1/systemone",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.JEV_API_KEY}`,
      },
      body: {
        model: target.model,
        state: stateText,
        questions: DECISION_QUESTIONS,
      },
    }),
    parseResponse: (json, headers) => {
      const answers = json?.answers ?? {};
      return {
        responseModel: json?.model ?? null,
        requestId: headers["x-typesafe-request-id"] || headers["cf-ray"] || "",
        inputTokens: json?.usage?.input_tokens ?? 0,
        outputTokens: json?.usage?.output_tokens ?? 0,
        passes: null,
        serverMs: null,
        containerMs: null,
        answerCount: Object.keys(answers).length,
        truncated: false,
      };
    },
  },
  baseten: {
    name: "baseten",
    envKeys: ["BASETEN_API_KEY"],
    modelsUrl: "https://inference.baseten.co/v1/models",
    defaultDelayMs: 1000,
    buildRequest: (target, env, stateText) => ({
      url: "https://inference.baseten.co/v1/systemone",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Api-Key ${env.BASETEN_API_KEY}`,
      },
      body: {
        model: target.model,
        state: stateText,
        questions: DECISION_QUESTIONS,
      },
    }),
    parseResponse: (json, headers) => {
      const answers = json?.answers ?? {};
      const recvAt = Number(headers["x-baseten-received-at"]);
      const sentAt = Number(headers["x-baseten-sent-at"]);
      const serverMs =
        Number.isFinite(recvAt) && Number.isFinite(sentAt) && sentAt >= recvAt
          ? sentAt - recvAt
          : null;
      const ctrRaw = headers["x-baseten-container-duration-minimum-ms"];
      const containerMs = ctrRaw != null && Number.isFinite(Number(ctrRaw)) ? Number(ctrRaw) : null;
      const hdrInTok = Number(headers["x-baseten-input-tokens"]);
      const inputTokens =
        json?.usage?.input_tokens ?? (Number.isFinite(hdrInTok) ? hdrInTok : 0);
      return {
        responseModel: json?.model ?? null,
        requestId: headers["x-baseten-request-id"] || "",
        inputTokens,
        outputTokens: json?.usage?.output_tokens ?? 0,
        passes: null,
        serverMs,
        containerMs,
        answerCount: Object.keys(answers).length,
        truncated: false,
      };
    },
  },
  cloudflare: {
    name: "cloudflare",
    envKeys: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_KEY"],
    defaultDelayMs: 900,
    buildRequest: (target, env, stateText) => {
      const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${target.cfPath}`;
      const body =
        target.task === "extraction"
          ? { model: target.model, state: stateText, fields: EXTRACTION_FIELDS }
          : { model: target.model, state: stateText, questions: DECISION_QUESTIONS };
      return {
        url,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.CLOUDFLARE_API_KEY}`,
        },
        body,
      };
    },
    parseResponse: (json, headers) => {
      if (json?.success === false) {
        throw new Error(`Cloudflare API success=false: ${JSON.stringify(json.errors)}`);
      }
      const res = json?.result ?? {};
      const answers = res?.answers ?? {};
      return {
        responseModel: res?.model ?? null,
        requestId: headers["cf-ray"] || "",
        inputTokens: res?.usage?.input_tokens ?? 0,
        outputTokens: res?.usage?.output_tokens ?? 0,
        passes: res?.usage?.passes ?? null,
        serverMs: null,
        containerMs: null,
        answerCount: Object.keys(answers).length,
        truncated: Boolean(res?.truncated),
      };
    },
  },
};

/**
 * Shared 3-question schema used identically across all 9 decision models
 * (covers all three core primitives: noul, choice, score).
 */
const DECISION_QUESTIONS = {
  needs_escalation: {
    type: "noul",
    instructions:
      "Does this case require immediate senior, executive, or on-call escalation due to urgency, outage impact, security risk, or high financial exposure?",
  },
  route_team: {
    type: "choice",
    instructions: "Which operational team should own the primary resolution of this case?",
    criteria: {
      billing: "Invoices, payment failures, duplicate charges, refunds, or contract pricing",
      fulfillment: "Damaged shipments, lost freight, warehouse delays, or physical delivery issues",
      engineering: "Software bugs, API errors, production outages, latency spikes, or infrastructure failures",
      security: "Unauthorized access, credential leaks, suspicious transactions, or compliance incidents",
    },
  },
  severity: {
    type: "score",
    instructions: "Rate the overall operational and customer severity of this case.",
    criteria: ["Low", "Moderate", "High", "Critical"],
  },
};

/**
 * Matched 3-field extraction schema for Cloudflare Clairic & Clairic-flash
 * evaluated over the exact same tiny and medium state texts.
 */
const EXTRACTION_FIELDS = {
  case_id: {
    type: "text",
    instructions: "Extract the primary ticket, invoice, or incident identifier (e.g. TKT-..., INV-..., INC-...).",
  },
  deadline_date: {
    type: "date",
    instructions: "Extract the explicit target deadline, SLA cutoff, or due date mentioned in the text.",
  },
  amount_usd: {
    type: "number",
    decimals: 2,
    unit: "USD",
    instructions: "Extract the primary total dollar amount or estimated financial exposure in USD.",
  },
};

/**
 * Target model definitions and verified pricing (USD per input token; output = $0).
 * Baseten pricing is refreshed live from GET /v1/models at startup.
 */
const ALL_TARGETS = [
  {
    id: "gemini:gemini-decision-2",
    shortName: "gemini-decision-2",
    provider: "gemini",
    task: "decision",
    model: "gemini-decision-2",
    paramsNote: "Proprietary",
    contextLimit: "262k",
    pricing: { inputPerTok: 0.0000001 }, // $0.10 / 1M input
  },
  {
    id: "jev:jev-1.16",
    shortName: "jev-1.16",
    provider: "jev",
    task: "decision",
    model: "jev-1.16.0",
    paramsNote: "Proprietary",
    contextLimit: "64k (262k opt-in)",
    pricing: { inputPerTok: 0.000000042 }, // $0.042 / 1M input
  },
  {
    id: "baseten:joey-1",
    shortName: "joey-1",
    provider: "baseten",
    task: "decision",
    model: "decision-models/baseten-joey-2b-latest",
    paramsNote: "2B (Qwen3.5)",
    contextLimit: "16k",
    pricing: { inputPerTok: 0.00000001 }, // $0.010 / 1M input
  },
  {
    id: "baseten:elephant-1",
    shortName: "elephant-1",
    provider: "baseten",
    task: "decision",
    model: "decision-models/baseten-elephant-9b-latest",
    paramsNote: "9B (Qwen3.5)",
    contextLimit: "16k",
    pricing: { inputPerTok: 0.000000035 }, // $0.035 / 1M input
  },
  {
    id: "baseten:groundhog-1",
    shortName: "groundhog-1",
    provider: "baseten",
    task: "decision",
    model: "decision-models/baseten-groundhog-latest",
    paramsNote: "26B-A4B MoE (Gemma 4)",
    contextLimit: "16k",
    pricing: { inputPerTok: 0.000000035 }, // $0.035 / 1M input
  },
  {
    id: "baseten:mammoth-1",
    shortName: "mammoth-1",
    provider: "baseten",
    task: "decision",
    model: "decision-models/baseten-mammoth-27b-latest",
    paramsNote: "27B (Qwen3.5)",
    contextLimit: "16k",
    pricing: { inputPerTok: 0.0000001 }, // $0.100 / 1M input
  },
  {
    id: "baseten:bison-1",
    shortName: "bison-1",
    provider: "baseten",
    task: "decision",
    model: "decision-models/baseten-bison-latest",
    paramsNote: "31B (Gemma 4)",
    contextLimit: "135k",
    pricing: { inputPerTok: 0.0000001 }, // $0.100 / 1M input
  },
  {
    id: "cloudflare:clef-2",
    shortName: "clef-2",
    provider: "cloudflare",
    task: "decision",
    model: "clef-2",
    cfPath: "@cf/cloudflare/clef-2",
    paramsNote: "Qwen4 MoE",
    contextLimit: "64k",
    pricing: { inputPerTok: 0.00000024 }, // $0.240 / 1M input (21,818 neurons)
  },
  {
    id: "cloudflare:clef-flash",
    shortName: "clef-flash",
    provider: "cloudflare",
    task: "decision",
    model: "clef-flash",
    cfPath: "@cf/cloudflare/clef-flash",
    paramsNote: "9B",
    contextLimit: "64k",
    pricing: { inputPerTok: 0.000000038 }, // $0.038 / 1M input (3,455 neurons)
  },
  {
    id: "cloudflare:clairic",
    shortName: "clairic",
    provider: "cloudflare",
    task: "extraction",
    model: "clairic",
    cfPath: "@cf/cloudflare/clairic",
    paramsNote: "27B (Extraction)",
    contextLimit: "64k",
    pricing: { inputPerTok: 0.00000024 }, // $0.240 / 1M input (21,818 neurons)
  },
  {
    id: "cloudflare:clairic-flash",
    shortName: "clairic-flash",
    provider: "cloudflare",
    task: "extraction",
    model: "clairic-flash",
    cfPath: "@cf/cloudflare/clairic-flash",
    paramsNote: "9B (Extraction)",
    contextLimit: "64k",
    pricing: { inputPerTok: 0.0000001 }, // $0.100 / 1M input (9,091 neurons)
  },
];

// 6 distinct tiny contexts (~55-80 state tokens each; unique opening prefixes)
const TINY_SCENARIOS = [
  "Case TKT-8410 (Northwind Freight, filed 2026-12-03): Pallet shipment arrived water-damaged at the Denver hub, putting $4,250.00 of cold-chain inventory at risk. Customer demands replacement dispatch before deadline 2026-12-09.",
  "Incident INC-9104 (Meridian Checkout API, logged 2026-12-05): Stripe webhook retries spiked to 68% HTTP 503 errors across EU-West merchants, stalling $38,900.00 in hourly checkout volume. Mitigation required before 2026-12-06.",
  "Billing Inquiry INV-5532 (Solstice Labs, submitted 2026-12-01): Finance noticed a duplicate annual enterprise seat charge of $12,480.00 on their corporate card and requested a credit memo by 2026-12-18.",
  "Security Alert SEC-3319 (Helios Cloud, flagged 2026-12-07): Automated DLP detected an unrotated production service-account key exported from a contractor workstation with access to $215,000.00 in active billing credits; mandatory audit cutoff is 2026-12-08.",
  "Order Question TKT-7741 (Bramble Home Goods, received 2026-12-04): Customer asked whether standard ground shipping on order $184.75 can be updated to a new apartment unit before scheduled carrier handoff on 2026-12-14.",
  "Production Fault INC-6288 (Vanguard Telemetry, reported 2026-12-06): Ingestion lag on kafka-partition-14 exceeded 45 minutes after firmware rollout r9412, triggering SLA credit exposure of $9,750.00 unless resolved by 2026-12-07.",
];

// Build 6 distinct medium contexts (~2,000-2,300 state tokens each; zero shared prefix)
function buildMediumScenario(idx) {
  const configs = [
    {
      id: "INC-4410",
      org: "Kestrel Payments Corp",
      category: "Multi-Region Checkout Degradation & Gateway Saturation",
      filed: "2026-12-02",
      deadline: "2026-12-04",
      amount: "148500.00",
      summary:
        "Sustained elevated 503 error rates and connection-pool exhaustion in payment-settlement and card-vault services following a mid-day routing table push.",
      services: ["edge-proxy", "card-vault", "payment-settlement", "fraud-scorer", "ledger-writer", "webhook-dispatcher"],
      regions: ["us-east-1", "eu-west-1", "ap-southeast-1"],
      stakeholder: "VP of Platform Reliability (Elena Rostova)",
    },
    {
      id: "INV-7821",
      org: "Alder & Pine Manufacturing",
      category: "Enterprise Contract Reconciliation & Duplicate Usage Billing Dispute",
      filed: "2026-12-01",
      deadline: "2026-12-19",
      amount: "64320.50",
      summary:
        "Quarterly metering reconciliation revealed overlapping tiered-overage charges across three subsidiary cost centers after an account hierarchy migration.",
      services: ["usage-aggregator", "invoice-engine", "tax-calculator", "erp-sync", "credit-memo-svc", "dunning-worker"],
      regions: ["us-central-1", "eu-central-1", "us-west-2"],
      stakeholder: "Corporate Controller (Marcus Vance)",
    },
    {
      id: "SEC-5902",
      org: "Boreal Biotech Systems",
      category: "Privileged API Token Anomaly & Cross-Tenant Export Investigation",
      filed: "2026-12-06",
      deadline: "2026-12-07",
      amount: "320000.00",
      summary:
        "SIEM correlation rules flagged bulk metadata enumeration from an unfamiliar ASN using a long-lived CI automation token tied to staging and production registries.",
      services: ["iam-broker", "kms-signer", "artifact-registry", "audit-collector", "egress-firewall", "session-guard"],
      regions: ["us-west-2", "eu-north-1", "us-east-2"],
      stakeholder: "CISO Office (Priya Subramanian)",
    },
    {
      id: "TKT-6134",
      org: "Harborline Cold-Chain Logistics",
      category: "Temperature Excursion & Delayed Customs Release on Priority Freight",
      filed: "2026-12-04",
      deadline: "2026-12-11",
      amount: "27890.00",
      summary:
        "Reefer telemetry across three intermodal containers drifted above 8.5C during port transfer while customs broker paperwork awaited amended manifest signatures.",
      services: ["dock-scheduler", "reefer-iot-hub", "customs-edi", "carrier-dispatch", "claims-intake", "coldstore-wms"],
      regions: ["port-longbeach", "port-rotterdam", "hub-chicago"],
      stakeholder: "Director of Supply Chain (Devon Alverez)",
    },
    {
      id: "INC-8309",
      org: "Cinder Search & Analytics",
      category: "Index Shard Imbalance & Query Tail Latency Regression",
      filed: "2026-12-05",
      deadline: "2026-12-08",
      amount: "52400.00",
      summary:
        "Rolling compaction on vector-index-cluster-b coincided with a schema backfill job, pushing p99 query latency above 3.2 seconds for Enterprise Search tenants.",
      services: ["query-router", "shard-coordinator", "vector-compactor", "cache-warmer", "ingest-pipeline", "quota-enforcer"],
      regions: ["us-east-1", "us-west-2", "ap-northeast-1"],
      stakeholder: "Head of Search Engineering (Kenji Takahashi)",
    },
    {
      id: "TKT-9055",
      org: "Redwood Retail Partners",
      category: "Holiday Peak Order Split Failure & Regional Warehouse Backlog",
      filed: "2026-12-03",
      deadline: "2026-12-12",
      amount: "19640.75",
      summary:
        "Multi-SKU orders routed to the Columbus fulfillment center failed automatic backorder splitting after an inventory snapshot drift, leaving 412 orders unmanifested.",
      services: ["order-splitter", "inventory-sync", "label-printer", "carrier-rate-api", "returns-portal", "wms-bridge"],
      regions: ["dc-columbus", "dc-dallas", "dc-reno"],
      stakeholder: "Operations Manager (Hannah Lindholm)",
    },
  ];

  const c = configs[idx % configs.length];
  const lines = [];

  // Unique opening paragraph per scenario (no shared prefix across variants)
  lines.push(
    `DOSSIER ${c.id} // ${c.org.toUpperCase()} // ${c.category}`,
    `Filed Date: ${c.filed} | Target Resolution Deadline: ${c.deadline} | Primary Financial Exposure: $${c.amount} USD | Executive Contact: ${c.stakeholder}`,
    `Executive Abstract: ${c.summary}`,
    ``,
    `1. Chronological Audit & Telemetry Extracts:`
  );

  // 20 rich, distinct log/event lines (~1,450-1,600 words total -> ~2,000-2,300 tokens)
  for (let i = 0; i < 20; i++) {
    const svc = c.services[(i + idx) % c.services.length];
    const reg = c.regions[(i * 2 + idx) % c.regions.length];
    const hour = String(8 + Math.floor(i / 3)).padStart(2, "0");
    const min = String((i * 11 + idx * 7) % 60).padStart(2, "0");
    const sec = String((i * 23 + idx * 13) % 60).padStart(2, "0");
    const p50 = 18 + ((i * 9 + idx * 5) % 65);
    const p99 = 240 + ((i * 71 + idx * 37) % 2800);
    const errPct = (((i * 13 + idx * 9) % 210) / 10).toFixed(2);
    const queueDepth = 35 + i * 24 + idx * 11;
    const cpuPct = 42 + ((i * 7 + idx * 11) % 55);
    const retries = (1.1 + ((i + idx) % 6) * 0.35).toFixed(2);
    const revId = `rel-${9100 + idx * 100 + i * 4}`;
    const actionNotes = [
      `Elevated timeout bursts observed when downstream batch workers waited on lease renewal across partition-${(i % 8) + 1}.`,
      `Automated health probes transitioned instance group ${svc}-${(i % 4) + 1} to degraded state; manual override remained disabled pending sign-off.`,
      `Customer-facing webhook deliveries accumulated in dead-letter topic dlq-${svc} with exponential backoff intervals approaching 180 seconds.`,
      `Operator annotation confirmed configuration checksum mismatch between control plane manifest ${revId} and regional edge cache snapshot.`,
      `Audit trail linked surge in concurrent client retries directly to missing jitter on SDK v4.2 fallback handler during transient gateway resets.`,
    ];
    lines.push(
      `  [${c.filed}T${hour}:${min}:${sec}Z] event=${String(i + 1).padStart(2, "0")} region=${reg} component=${svc} release=${revId} ` +
        `p50_ms=${p50} p99_ms=${p99} error_rate=${errPct}% cpu=${cpuPct}% queue=${queueDepth} retry_factor=${retries}x — ${actionNotes[(i + idx) % actionNotes.length]}`
    );
  }

  lines.push(
    ``,
    `2. Cross-Team Correspondence & Account Context:`,
    `- Account Tier: Enterprise Strategic (99.95% uptime SLA with progressive monthly credit penalties triggered after 45 cumulative minutes of severity-1 impact).`,
    `- Customer Communication Log: ${c.org} opened priority thread referencing ${c.id} and explicitly reiterated that formal resolution or verified containment must be delivered on or before ${c.deadline} to prevent escalation to legal procurement and avoid realizing the full $${c.amount} financial impact.`,
    `- Preliminary Triage Notes: On-call engineer reviewed recent config diffs, verified database replication lag stayed under 120 ms on standby nodes, captured heap and network packet samples from ${c.regions[0]}, and flagged that cross-functional coordination with ${c.stakeholder} is needed once primary ownership is assigned.`,
    `- Compliance & Audit Checklist: Preserve immutable raw logs for 90 days, attach root-cause timeline to ${c.id}, reconcile any affected billing or fulfillment records prior to closing, and verify automated rollback guardrails before lifting freeze.`
  );

  return lines.join("\n");
}

const PROFILES = [
  {
    name: "tiny",
    estTokens: 350,
    description: "Tiny context (~60-90 state tok; ~250-450 total in tok)",
    buildState: (rep) => TINY_SCENARIOS[rep % TINY_SCENARIOS.length],
  },
  {
    name: "medium",
    estTokens: 2600,
    description: "Medium context (~2.0k-2.3k state tok; ~2.3k-2.8k total in tok)",
    buildState: (rep) => buildMediumScenario(rep),
  },
];

function parseArgs(argv) {
  const opts = {
    targets: "all",
    repeats: 6,
    probeOnly: false,
    skipProbe: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--targets" && argv[i + 1]) {
      opts.targets = argv[++i];
    } else if ((arg === "--repeats" || arg === "--runs") && argv[i + 1]) {
      opts.repeats = Math.max(1, parseInt(argv[++i], 10));
    } else if (arg === "--probe-only") {
      opts.probeOnly = true;
    } else if (arg === "--skip-probe") {
      opts.skipProbe = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node bench.mjs [--targets all|gemini|jev|baseten|cloudflare|decision|extraction|<id>] [--repeats 6] [--skip-probe] [--probe-only]"
      );
      process.exit(0);
    }
  }
  return opts;
}

function selectTargets(selector) {
  if (selector === "all") return ALL_TARGETS;
  const parts = selector.split(",").map((s) => s.trim().toLowerCase());
  return ALL_TARGETS.filter(
    (t) =>
      parts.includes(t.provider.toLowerCase()) ||
      parts.includes(t.task.toLowerCase()) ||
      parts.includes(t.id.toLowerCase()) ||
      parts.includes(t.shortName.toLowerCase()) ||
      parts.includes(t.model.toLowerCase())
  );
}

function loadEnv(envPath) {
  const env = { ...process.env };
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in env) || !env[key]) {
        env[key] = val;
      }
    }
  }
  return env;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseDurationMs(str) {
  if (!str) return 0;
  const s = String(str).trim();
  if (/^[0-9.]+$/.test(s)) return Math.ceil(Number(s) * 1000);
  let total = 0;
  const re = /([0-9.]+)(ms|s|m|h)/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const val = Number(m[1]);
    if (m[2] === "ms") total += val;
    else if (m[2] === "s") total += val * 1000;
    else if (m[2] === "m") total += val * 60_000;
    else if (m[2] === "h") total += val * 3_600_000;
  }
  return Math.ceil(total);
}

/**
 * Performs an HTTPS POST using the provider's persistent keep-alive agent.
 * Measures exact wall-clock TTFB and full request-to-parsed-answer latency,
 * and reports whether the underlying TLS socket was reused.
 */
function httpsPostJson(urlStr, headers, bodyObj, agent, timeoutMs = 45_000) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const payloadStr = JSON.stringify(bodyObj);
    const payloadBuf = Buffer.from(payloadStr, "utf8");

    const t0 = performance.now();
    let tHeaders = null;
    let settled = false;

    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        agent,
        headers: {
          ...headers,
          "Content-Length": payloadBuf.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        tHeaders = performance.now();
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          if (settled) return;
          settled = true;
          const rawBody = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(rawBody);
          } catch {
            // handled below if status is 200 or error
          }
          const tEnd = performance.now();
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            rawBody,
            json,
            reusedSocket: Boolean(req.reusedSocket),
            ttfbMs: tHeaders - t0,
            totalMs: tEnd - t0,
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });

    req.write(payloadBuf);
    req.end();
  });
}

async function refreshBasetenPricing(targets, env) {
  const basetenTargets = targets.filter((t) => t.provider === "baseten");
  if (basetenTargets.length === 0) return;

  const res = await fetch(PROVIDERS.baseten.modelsUrl, {
    headers: { Authorization: `Api-Key ${env.BASETEN_API_KEY}` },
  });
  if (!res.ok) {
    throw new Error(`baseten GET /v1/models failed: HTTP ${res.status} ${await res.text()}`);
  }
  const body = await res.json();
  const byId = new Map((body.data ?? []).map((m) => [m.id, m]));
  for (const t of basetenTargets) {
    const m = byId.get(t.model);
    if (!m) throw new Error(`Model not listed on Baseten /v1/models: ${t.model}`);
    if (m.pricing?.prompt != null) {
      t.pricing.inputPerTok = Number(m.pricing.prompt);
    }
    console.log(
      `  [baseten   ] ${t.shortName.padEnd(14)} (${t.model}) | ok | in=$${(t.pricing.inputPerTok * 1e6).toFixed(3)}/1M | ctx=${m.context_length ?? t.contextLimit}`
    );
  }
}

/**
 * Maintains log.txt with:
 *   Line 1: accumulated spending summary (updated in place)
 *   Lines 2+: append-only log, one row per API request (existing rows untouched)
 */
function appendRequestLog(entry) {
  let accumulatedUsd = 0;
  let existingRows = [];

  if (fs.existsSync(LOG_PATH)) {
    const content = fs.readFileSync(LOG_PATH, "utf8");
    const lines = content.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length > 0) {
      const match = lines[0].match(/ACCUMULATED_SPENDING_USD=\$([0-9.eE+-]+)/);
      if (match) {
        accumulatedUsd = Number(match[1]) || 0;
        existingRows = lines.slice(1);
      } else {
        existingRows = lines;
      }
    }
  }

  accumulatedUsd += entry.costUsd;
  const totalRequests = existingRows.length + 1;

  const firstRow = [
    `ACCUMULATED_SPENDING_USD=$${accumulatedUsd.toFixed(6)}`,
    `TOTAL_REQUESTS=${totalRequests}`,
    `UPDATED_AT=${entry.timestamp}`,
  ].join(" | ");

  const requestRow = [
    entry.timestamp,
    `kind=${entry.kind}`,
    `provider=${entry.provider}`,
    `task=${entry.task}`,
    `profile=${entry.profile}`,
    `run=${entry.run}`,
    `model=${entry.shortName}`,
    `api_model=${entry.apiModel}`,
    `req_id=${entry.requestId || "-"}`,
    `status=${entry.status}`,
    `reused=${entry.reusedSocket ? "1" : "0"}`,
    `input_tok=${entry.inputTokens}`,
    `output_tok=${entry.outputTokens}`,
    `passes=${entry.passes != null ? entry.passes : "-"}`,
    `answers=${entry.answerCount}`,
    `ttfb_ms=${entry.ttfbMs != null ? entry.ttfbMs.toFixed(1) : "NaN"}`,
    `total_ms=${entry.totalMs.toFixed(1)}`,
    `srv_ms=${entry.serverMs != null ? entry.serverMs.toFixed(1) : "-"}`,
    `ctr_ms=${entry.containerMs != null ? entry.containerMs.toFixed(1) : "-"}`,
    `note=${entry.note || "ok"}`,
    `cost_usd=$${entry.costUsd.toFixed(6)}`,
  ].join(" | ");

  const allLines = [firstRow, ...existingRows, requestRow];
  fs.writeFileSync(LOG_PATH, allLines.join("\n") + "\n", "utf8");
  return accumulatedUsd;
}

async function runSingleRequest({ target, env, stateText, kind, profile, run }) {
  const prov = PROVIDERS[target.provider];
  const agent = PROVIDER_AGENTS[target.provider];
  const reqSpec = prov.buildRequest(target, env, stateText);

  const resp = await httpsPostJson(reqSpec.url, reqSpec.headers, reqSpec.body, agent);
  const rlRemTokens = resp.headers["x-ratelimit-remaining-tokens"];
  const rlRemReqs = resp.headers["x-ratelimit-remaining-requests"];
  const rlResetTokens = resp.headers["x-ratelimit-reset-tokens"];
  const retryAfterHdr = resp.headers["retry-after"];

  if (resp.status < 200 || resp.status >= 300) {
    const timestamp = new Date().toISOString();
    const errSnippet = resp.rawBody.slice(0, 90).replace(/\s+/g, " ");
    appendRequestLog({
      timestamp,
      kind,
      provider: target.provider,
      task: target.task,
      profile,
      run,
      shortName: target.shortName,
      apiModel: target.model,
      requestId:
        resp.headers["x-baseten-request-id"] ||
        resp.headers["x-typesafe-request-id"] ||
        resp.headers["cf-ray"] ||
        "",
      status: resp.status,
      reusedSocket: resp.reusedSocket,
      inputTokens: 0,
      outputTokens: 0,
      passes: null,
      answerCount: 0,
      ttfbMs: resp.ttfbMs,
      totalMs: resp.totalMs,
      serverMs: null,
      containerMs: null,
      note: `error:${errSnippet}`,
      costUsd: 0,
    });
    const err = new Error(`HTTP ${resp.status} for ${target.id}: ${resp.rawBody.slice(0, 300)}`);
    err.status = resp.status;
    err.retryAfterMs =
      parseDurationMs(retryAfterHdr) || parseDurationMs(rlResetTokens) || 0;
    const mRetry = resp.rawBody.match(/try again in ([0-9.]+(?:ms|s|m))/i);
    if (mRetry) {
      err.retryAfterMs = Math.max(err.retryAfterMs, parseDurationMs(mRetry[1]));
    }
    throw err;
  }

  if (!resp.json) {
    throw new Error(`Invalid JSON response for ${target.id}: ${resp.rawBody.slice(0, 200)}`);
  }

  const parsed = prov.parseResponse(resp.json, resp.headers);
  const expectedAnswers = target.task === "extraction" ? 3 : 3;
  if (parsed.answerCount < expectedAnswers) {
    throw new Error(
      `Incomplete answers for ${target.id}: got ${parsed.answerCount}, expected ${expectedAnswers}`
    );
  }

  const costUsd = parsed.inputTokens * target.pricing.inputPerTok;
  const timestamp = new Date().toISOString();
  const note = parsed.truncated ? "truncated" : "ok";

  const accumulatedUsd = appendRequestLog({
    timestamp,
    kind,
    provider: target.provider,
    task: target.task,
    profile,
    run,
    shortName: target.shortName,
    apiModel: parsed.responseModel || target.model,
    requestId: parsed.requestId,
    status: resp.status,
    reusedSocket: resp.reusedSocket,
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    passes: parsed.passes,
    answerCount: parsed.answerCount,
    ttfbMs: resp.ttfbMs,
    totalMs: resp.totalMs,
    serverMs: parsed.serverMs,
    containerMs: parsed.containerMs,
    note,
    costUsd,
  });

  return {
    targetId: target.id,
    shortName: target.shortName,
    provider: target.provider,
    task: target.task,
    apiModel: parsed.responseModel || target.model,
    profile,
    run,
    requestId: parsed.requestId,
    reusedSocket: resp.reusedSocket,
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    passes: parsed.passes,
    ttfbMs: resp.ttfbMs,
    totalMs: resp.totalMs,
    serverMs: parsed.serverMs,
    containerMs: parsed.containerMs,
    truncated: parsed.truncated,
    costUsd,
    accumulatedUsd,
    rlRemainingTokens: rlRemTokens != null ? Number(rlRemTokens) : null,
    rlRemainingRequests: rlRemReqs != null ? Number(rlRemReqs) : null,
    rlResetTokensMs: parseDurationMs(rlResetTokens),
  };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarize(values) {
  const valid = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  const n = valid.length;
  if (n === 0) {
    return {
      n: 0,
      min: NaN,
      p25: NaN,
      p50: NaN,
      p75: NaN,
      p90: NaN,
      max: NaN,
      mean: NaN,
      sd: NaN,
      cv: NaN,
      iqr: NaN,
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const variance =
    n > 1 ? sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1) : 0;
  const sd = Math.sqrt(variance);
  const cv = mean !== 0 ? (sd / mean) * 100 : NaN;
  const p25 = percentile(sorted, 0.25);
  const p50 = percentile(sorted, 0.5);
  const p75 = percentile(sorted, 0.75);
  const p90 = percentile(sorted, 0.9);
  return {
    n,
    min: sorted[0],
    p25,
    p50,
    p75,
    p90,
    max: sorted[n - 1],
    mean,
    sd,
    cv,
    iqr: p75 - p25,
  };
}

function fmtStat(s, unit = "ms") {
  if (s.n === 0) return "n=0";
  return (
    `p50=${s.p50.toFixed(1)}${unit} | mean=${s.mean.toFixed(1)}${unit} ± ${s.sd.toFixed(1)} ` +
    `(CV=${s.cv.toFixed(1)}%, IQR=${s.iqr.toFixed(1)}) | min=${s.min.toFixed(1)} p90=${s.p90.toFixed(1)} max=${s.max.toFixed(1)}`
  );
}

async function runProviderQueue(providerName, providerTargets, trials, opts, env) {
  const prov = PROVIDERS[providerName];
  const resultsByTarget = Object.fromEntries(providerTargets.map((t) => [t.id, []]));
  const rlState = Object.fromEntries(
    providerTargets.map((t) => [t.id, { remainingTokens: Infinity, remainingReqs: Infinity, resetAt: 0 }])
  );

  // 1. Warmup probe per target (warms TLS socket & any cold replica)
  if (!opts.skipProbe) {
    for (const target of providerTargets) {
      const nonce = crypto.randomBytes(3).toString("hex");
      const probeState = `[Probe ${nonce}] Ticket #TKT-1001 (2026-12-01): Invoice $450.00 due 2026-12-15 was billed twice and customer requested urgent review.`;
      try {
        const r = await runSingleRequest({
          target,
          env,
          stateText: probeState,
          kind: "probe",
          profile: "probe",
          run: 0,
        });
        const extra = [
          r.serverMs != null ? `srv=${r.serverMs.toFixed(0)}ms` : null,
          r.containerMs != null ? `ctr=${r.containerMs.toFixed(0)}ms` : null,
          r.passes != null ? `passes=${r.passes}` : null,
        ]
          .filter(Boolean)
          .join(" ");
        console.log(
          `  [probe  ] ${target.id.padEnd(26)} | in=${String(r.inputTokens).padStart(4)} | total=${r.totalMs.toFixed(1).padStart(7)}ms (ttfb=${r.ttfbMs.toFixed(1).padStart(6)}ms) | warm=${r.reusedSocket ? "Y" : "N"}${extra ? " | " + extra : ""} | $${r.costUsd.toFixed(6)}`
        );
      } catch (err) {
        console.error(`  [probe  ] ${target.id} FAILED: ${err.message}`);
        throw err;
      }
      if (prov.defaultDelayMs > 0) await sleep(prov.defaultDelayMs);
    }
  }

  if (opts.probeOnly) return resultsByTarget;

  // 2. Measured interleaved trials (tiny, medium, tiny, medium, ...)
  for (const trial of trials) {
    for (const target of providerTargets) {
      const state = rlState[target.id];
      const now = Date.now();
      if (
        (state.remainingTokens < trial.estTokens || state.remainingReqs <= 2) &&
        state.resetAt > now
      ) {
        const waitMs = state.resetAt - now + 600;
        console.log(
          `  [pace   ] ${target.id} waiting ${(waitMs / 1000).toFixed(1)}s for rate-limit reset`
        );
        await sleep(waitMs);
        state.remainingTokens = Infinity;
        state.remainingReqs = Infinity;
      }

      let attempt = 0;
      while (attempt < 5) {
        attempt++;
        try {
          const r = await runSingleRequest({
            target,
            env,
            stateText: trial.stateText,
            kind: "bench",
            profile: trial.profile,
            run: trial.trialNum,
          });
          resultsByTarget[target.id].push(r);
          if (r.rlRemainingTokens != null || r.rlRemainingRequests != null) {
            if (r.rlRemainingTokens != null) state.remainingTokens = r.rlRemainingTokens;
            if (r.rlRemainingRequests != null) state.remainingReqs = r.rlRemainingRequests;
            state.resetAt = Date.now() + (r.rlResetTokensMs || 60_000);
          }
          const extra = [
            r.serverMs != null ? `srv=${r.serverMs.toFixed(0)}ms` : null,
            r.containerMs != null ? `ctr=${r.containerMs.toFixed(0)}ms` : null,
            r.passes != null ? `passes=${r.passes}` : null,
          ]
            .filter(Boolean)
            .join(" ");
          console.log(
            `  [${String(trial.trialNum).padStart(2)}/${trials.length} ${trial.profile.padEnd(6)}] ${target.id.padEnd(26)} | in=${String(r.inputTokens).padStart(4)} | total=${r.totalMs.toFixed(1).padStart(7)}ms (ttfb=${r.ttfbMs.toFixed(1).padStart(6)}ms) | warm=${r.reusedSocket ? "Y" : "N"}${extra ? " | " + extra : ""} | $${r.costUsd.toFixed(6)}`
          );
          break;
        } catch (err) {
          const retryable = err.status === 429 || (err.status >= 500 && err.status < 600);
          if (retryable && attempt < 5) {
            const backoffMs = Math.max(err.retryAfterMs + 1000, 4000 * attempt);
            console.warn(
              `  [${trial.trialNum} ${trial.profile}] ${target.id}: HTTP ${err.status}, sleeping ${(backoffMs / 1000).toFixed(1)}s (attempt ${attempt}/5)...`
            );
            await sleep(backoffMs);
            state.remainingTokens = Infinity;
            state.remainingReqs = Infinity;
            continue;
          }
          console.error(`  [${trial.trialNum} ${trial.profile}] ${target.id} FAILED: ${err.message}`);
          break;
        }
      }

      if (prov.defaultDelayMs > 0) {
        await sleep(prov.defaultDelayMs);
      }
    }
  }

  return resultsByTarget;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const env = loadEnv(ENV_PATH);
  const targets = selectTargets(opts.targets);
  if (targets.length === 0) {
    console.error(`No targets matched --targets ${opts.targets}`);
    process.exit(1);
  }

  // Validate required env vars upfront
  const providersNeeded = [...new Set(targets.map((t) => t.provider))];
  for (const pName of providersNeeded) {
    for (const k of PROVIDERS[pName].envKeys) {
      if (!env[k]) {
        throw new Error(`Missing ${k} in ${ENV_PATH} or environment.`);
      }
    }
  }

  console.log(`=== Step 1: Checking provider metadata & pricing (${targets.length} targets) ===`);
  await refreshBasetenPricing(targets, env);
  for (const t of targets.filter((x) => x.provider !== "baseten")) {
    console.log(
      `  [${t.provider.padEnd(10)}] ${t.shortName.padEnd(18)} (${t.model}) | task=${t.task} | in=$${(t.pricing.inputPerTok * 1e6).toFixed(3)}/1M | ctx=${t.contextLimit}`
    );
  }

  // Build identical interleaved trial sequence (tiny, medium, tiny, medium, ...)
  const trials = [];
  let trialNum = 0;
  for (let rep = 0; rep < opts.repeats; rep++) {
    for (const profile of PROFILES) {
      trialNum++;
      const nonce = crypto.randomBytes(4).toString("hex");
      const baseState = profile.buildState(rep);
      trials.push({
        trialNum,
        profile: profile.name,
        estTokens: profile.estTokens,
        stateText: `[Ref ${trialNum}-${nonce}] ${baseState}`,
      });
    }
  }

  console.log(
    `\n=== Step 2: Running ${opts.probeOnly ? "Warmup Probes Only" : `Warmup Probes + Interleaved Latency Suite (${PROFILES.length} profiles x ${opts.repeats} repeats = ${trials.length} measured runs/target)`} ===`
  );

  const byProvider = new Map();
  for (const t of targets) {
    if (!byProvider.has(t.provider)) byProvider.set(t.provider, []);
    byProvider.get(t.provider).push(t);
  }

  const providerResults = await Promise.all(
    [...byProvider.entries()].map(([pName, pTargets]) =>
      runProviderQueue(pName, pTargets, trials, opts, env)
    )
  );

  const resultsByTarget = Object.assign({}, ...providerResults);

  // Destroy keep-alive sockets so Node exits cleanly
  for (const agent of Object.values(PROVIDER_AGENTS)) {
    agent.destroy();
  }

  if (opts.probeOnly) {
    console.log(`\nProbe complete. Log updated at ${LOG_PATH}`);
    return;
  }

  console.log("\n=== Per-Profile Latency Summary (Current Run) ===");
  for (const profile of PROFILES) {
    console.log(`\nProfile: ${profile.name} (${profile.description})`);
    for (const target of targets) {
      const rows = (resultsByTarget[target.id] ?? []).filter((r) => r.profile === profile.name);
      const total = summarize(rows.map((r) => r.totalMs));
      const srv = summarize(rows.map((r) => r.serverMs));
      const ctr = summarize(rows.map((r) => r.containerMs));
      const avgIn = rows.length ? rows.reduce((s, r) => s + r.inputTokens, 0) / rows.length : 0;
      const srvStr = srv.n > 0 ? ` | srv_p50=${srv.p50.toFixed(1)}ms` : "";
      const ctrStr = ctr.n > 0 ? ` ctr_p50=${ctr.p50.toFixed(1)}ms` : "";
      console.log(
        `  ${target.id.padEnd(26)} (n=${rows.length}, in≈${String(Math.round(avgIn)).padStart(4)}) | ${fmtStat(total, "ms")}${srvStr}${ctrStr}`
      );
    }
  }

  console.log("\n=== Overall Latency Summary (All Profiles Combined) ===");
  for (const target of targets) {
    const rows = resultsByTarget[target.id] ?? [];
    const total = summarize(rows.map((r) => r.totalMs));
    const cost = rows.reduce((s, r) => s + r.costUsd, 0);
    console.log(
      `  ${target.id.padEnd(26)} [n=${rows.length}, cost=$${cost.toFixed(6)}] | ${fmtStat(total, "ms")}`
    );
  }

  const firstLine = fs.existsSync(LOG_PATH) ? fs.readFileSync(LOG_PATH, "utf8").split("\n")[0] : "";
  console.log(`\nLog summary: ${firstLine}`);
  console.log(`Log file: ${LOG_PATH}`);
}

main().catch((err) => {
  for (const agent of Object.values(PROVIDER_AGENTS)) agent.destroy();
  console.error("Fatal error:", err);
  process.exit(1);
});
