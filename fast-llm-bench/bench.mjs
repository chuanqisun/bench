#!/usr/bin/env node
/**
 * Multi-provider LLM latency & throughput variance benchmark for:
 *   - Baseten:  deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast, deepseek-ai/DeepSeek-V4.1-Flash-1017, deepseek-ai/DeepSeek-V4.1-Flash-1214-Fast, openai/gpt-oss-120b
 *   - Cerebras: gpt-oss-120b, qwen-3.8-27b, inkling-2-small
 *   - Groq:     openai/gpt-oss-120b, qwen/qwen3.8-27b
 *
 * Measures:
 *   - TTFT (Time to First Token, any output token including reasoning)
 *   - TTFA (Time to First Answer, first non-empty `delta.content` token)
 *   - Decode throughput (tok/s across generated completion tokens after first token)
 *   - E2E throughput (tok/s including TTFT)
 *   - Server-reported decode tok/s (when provider includes `completion_time`)
 *   - Variance statistics (p50, mean, SD, CV%, IQR, min, p90, max) across 4 prompt profiles
 *
 * Maintains `log.txt` with accumulated spending on line 1 and append-only
 * per-request rows on lines 2+.
 *
 * Usage:
 *   node bench.mjs [--targets new|all|baseten|cerebras|groq|deepseek] [--repeats 3] [--max-tokens 1000] [--skip-probe] [--probe-only]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, ".env");
const LOG_PATH = path.join(__dirname, "log.txt");

const HARD_MAX_TOKENS = 1000;

const PROVIDERS = {
  baseten: {
    name: "baseten",
    chatUrl: "https://inference.baseten.co/v1/chat/completions",
    modelsUrl: "https://inference.baseten.co/v1/models",
    envKey: "BASETEN_API_KEY",
    authHeader: (key) => `Api-Key ${key}`,
    defaultDelayMs: 1500,
  },
  cerebras: {
    name: "cerebras",
    chatUrl: "https://api.cerebras.ai/v1/chat/completions",
    modelsUrl: "https://api.cerebras.ai/v1/models",
    envKey: "CEREBRAS_API_KEY",
    authHeader: (key) => `Bearer ${key}`,
    defaultDelayMs: 600,
  },
  groq: {
    name: "groq",
    chatUrl: "https://api.groq.com/openai/v1/chat/completions",
    modelsUrl: "https://api.groq.com/openai/v1/models",
    envKey: "GROQ_API_KEY",
    authHeader: (key) => `Bearer ${key}`,
    defaultDelayMs: 800,
  },
};

/**
 * Target model definitions and verified pricing (USD per token).
 * Baseten pricing is refreshed live from GET /v1/models on startup.
 * Cerebras & Groq pricing reflects published pay-as-you-go rates (2026-12-09).
 */
const ALL_TARGETS = [
  {
    id: "baseten:deepseek-fast",
    group: "deepseek",
    provider: "baseten",
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast",
    maxTokensField: "max_tokens",
    extraBody: {
      reasoning_effort: "none",
      stream_options: { include_usage: true, continuous_usage_stats: true },
      top_p: 1,
      temperature: 1,
      presence_penalty: 0,
      frequency_penalty: 0,
    },
    reasoningMode: "off (reasoning_effort=none)",
    pricing: { prompt: 0.0000006, completion: 0.0000024, input_cache_read: 0.000000014 },
  },
  {
    id: "baseten:deepseek-std",
    group: "deepseek",
    provider: "baseten",
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    maxTokensField: "max_tokens",
    extraBody: {
      reasoning_effort: "none",
      stream_options: { include_usage: true, continuous_usage_stats: true },
      top_p: 1,
      temperature: 1,
      presence_penalty: 0,
      frequency_penalty: 0,
    },
    reasoningMode: "off (reasoning_effort=none)",
    pricing: { prompt: 0.0000003, completion: 0.0000012, input_cache_read: 0.000000007 },
  },
  {
    id: "baseten:gpt-oss-120b",
    group: "new",
    provider: "baseten",
    model: "openai/gpt-oss-120b",
    maxTokensField: "max_tokens",
    extraBody: {
      reasoning_effort: "low",
      stream_options: { include_usage: true, continuous_usage_stats: true },
      temperature: 1,
    },
    reasoningMode: "min (reasoning_effort=low; always-on)",
    pricing: { prompt: 0.0000001, completion: 0.0000005, input_cache_read: 0.0000001 },
  },
  {
    id: "cerebras:gpt-oss-120b",
    group: "new",
    provider: "cerebras",
    model: "gpt-oss-120b",
    maxTokensField: "max_completion_tokens",
    extraBody: {
      reasoning_effort: "low",
      stream_options: { include_usage: true },
      temperature: 1,
      top_p: 1,
    },
    reasoningMode: "min (reasoning_effort=low; always-on)",
    pricing: { prompt: 0.00000035, completion: 0.00000075, input_cache_read: 0.00000035 },
  },
  {
    id: "cerebras:qwen-3.8-27b",
    group: "new",
    provider: "cerebras",
    model: "qwen-3.8-27b",
    maxTokensField: "max_completion_tokens",
    extraBody: {
      disable_reasoning: true,
      stream_options: { include_usage: true },
      temperature: 1,
      top_p: 1,
    },
    reasoningMode: "off (disable_reasoning=true)",
    pricing: { prompt: 0.00000099, completion: 0.00000149, input_cache_read: 0.00000099 },
  },
  {
    id: "groq:gpt-oss-120b",
    group: "new",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    maxTokensField: "max_completion_tokens",
    extraBody: {
      reasoning_effort: "low",
      stream_options: { include_usage: true },
      temperature: 1,
      top_p: 1,
    },
    reasoningMode: "min (reasoning_effort=low; always-on)",
    pricing: { prompt: 0.00000033, completion: 0.00000071, input_cache_read: 0.00000017 },
  },
  {
    id: "groq:qwen3.8-27b",
    group: "new",
    provider: "groq",
    model: "qwen/qwen3.8-27b",
    maxTokensField: "max_completion_tokens",
    extraBody: {
      reasoning_effort: "none",
      stream_options: { include_usage: true },
      temperature: 1,
      top_p: 1,
    },
    reasoningMode: "off (reasoning_effort=none)",
    pricing: { prompt: 0.0000008, completion: 0.000004, input_cache_read: 0.0000004 },
  },
  {
    id: "cerebras:inkling-2-small",
    group: "dec16",
    provider: "cerebras",
    model: "inkling-2-small",
    maxTokensField: "max_completion_tokens",
    extraBody: {
      reasoning_effort: "none",
      stream_options: { include_usage: true },
      temperature: 1,
      top_p: 1,
    },
    reasoningMode: "off (reasoning_effort=none)",
    pricing: { prompt: 0.00000019, completion: 0.0000015, input_cache_read: 0.00000019 },
  },
  {
    id: "baseten:deepseek-1214-fast",
    group: "dec16",
    provider: "baseten",
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1214-Fast",
    maxTokensField: "max_tokens",
    extraBody: {
      reasoning_effort: "none",
      stream_options: { include_usage: true, continuous_usage_stats: true },
      top_p: 1,
      temperature: 1,
      presence_penalty: 0,
      frequency_penalty: 0,
    },
    reasoningMode: "off (reasoning_effort=none)",
    pricing: { prompt: 0.0000005, completion: 0.000002, input_cache_read: 0.00000001 },
  },
];

function buildLongContextPrompt(variantIdx) {
  const services = [
    "edge-gateway",
    "auth-token-broker",
    "order-orchestrator",
    "inventory-ledger",
    "payment-settlement",
    "search-indexer",
    "feature-store",
    "notification-fanout",
  ];
  const regions = ["us-east-1", "us-west-2", "eu-central-1", "ap-northeast-1"];
  const sections = [];
  sections.push(
    `INCIDENT DOSSIER #INC-${4100 + variantIdx}: Multi-Region Tail Latency & Cascade Saturation`,
    `Review the full service telemetry, deployment timeline, and error logs below. Produce a structured root-cause analysis, timeline correlation table, immediate mitigations, and long-term architectural hardening plan.\n`
  );

  for (let i = 0; i < 42; i++) {
    const svc = services[(i + variantIdx) % services.length];
    const reg = regions[(i * 3 + variantIdx) % regions.length];
    const p50 = 12 + ((i * 7 + variantIdx * 5) % 45);
    const p99 = 180 + ((i * 43 + variantIdx * 29) % 1900);
    const errRate = (((i * 11 + variantIdx * 3) % 140) / 10).toFixed(2);
    const cpu = 38 + ((i * 13 + variantIdx * 7) % 60);
    const connPool = 65 + ((i * 5 + variantIdx * 11) % 35);
    const minute = String(10 + Math.floor(i / 2)).padStart(2, "0");
    const sec = String((i * 19 + variantIdx * 7) % 60).padStart(2, "0");
    sections.push(
      `[2026-12-08T14:${minute}:${sec}Z] region=${reg} service=${svc} shard=${(i % 16) + 1} ` +
        `p50_ms=${p50} p99_ms=${p99} error_pct=${errRate}% cpu_pct=${cpu}% db_pool_util=${connPool}% ` +
        `retry_amplification=${(1 + ((i + variantIdx) % 5) * 0.45).toFixed(2)}x ` +
        `note="Upstream deadline exceeded while awaiting quorum ack from replica-${(i % 3) + 1}; ` +
        `circuit_breaker=${i % 4 === 0 ? "HALF_OPEN" : "CLOSED"} queue_depth=${40 + i * 17} ` +
        `gc_pause_ms=${15 + ((i * 9) % 210)} build_sha=r${88200 + i * 3 + variantIdx}"`
    );
  }

  sections.push(
    `\nQuestions to answer thoroughly:`,
    `1. Which service and region triggered the initial saturation wave, and how did retry amplification propagate?`,
    `2. Quantify the correlation between db_pool_util, gc_pause_ms, and p99 latency across shards.`,
    `3. Provide prioritized P0/P1/P2 remediation steps with concrete config parameters (timeouts, jitter, circuit breaker thresholds, bulkheads).`
  );
  return sections.join("\n");
}

const PROMPT_PROFILES = [
  {
    name: "short_prose",
    estTokens: 1150,
    description: "Short prompt (~50 tok) -> creative narrative prose",
    prompts: [
      "Write a vivid, richly detailed short story about an oceanographer aboard a deep-sea research vessel who discovers an unexpected acoustic pattern echoing from an uncharted hydrothermal vent field.",
      "Write an evocative narrative essay describing a winter night shift inside a century-old astronomical observatory on a high mountain ridge, focusing on sensory details, instruments, and human reflection.",
      "Write a gripping fictional chronicle of a clockmaker in 19th-century Prague commissioned to restore an astronomical tower clock whose hidden gear train encodes a forgotten celestial calendar.",
    ],
  },
  {
    name: "short_code",
    estTokens: 1150,
    description: "Short prompt (~55 tok) -> dense systems code",
    prompts: [
      "Implement a complete, production-quality token-bucket and sliding-window rate limiter library in TypeScript with per-key state, burst handling, TTL eviction, middleware helper, and thorough unit tests.",
      "Implement a complete in-memory write-ahead log (WAL) and crash-recoverable key-value store in Python with checksum framing, log compaction, snapshot restore, and edge-case tests.",
      "Implement a complete lock-free-style ring buffer and async worker pool scheduler in modern JavaScript (ESM) with backpressure, priority queues, cancellation via AbortSignal, and unit tests.",
    ],
  },
  {
    name: "short_json",
    estTokens: 1150,
    description: "Short prompt (~60 tok) -> structured JSON data",
    prompts: [
      "Output a valid, richly populated JSON document (no markdown fences) modeling an e-commerce observability catalog with 15 microservices, each containing owner, SLOs, dependencies, alerts, runbook URLs, and 3 synthetic metrics.",
      "Output a valid, richly populated JSON document (no markdown fences) representing a realistic airline schedule dataset of 18 international flights with aircraft specs, crew rosters, gate assignments, layovers, and fare buckets.",
      "Output a valid, richly populated JSON document (no markdown fences) describing a 16-node cloud Kubernetes cluster topology with node pools, taints, workloads, resource quotas, network policies, and autoscaling rules.",
    ],
  },
  {
    name: "long_context",
    estTokens: 6400,
    description: "Long prompt (~4.5k-5k tok) -> incident analysis",
    prompts: [
      buildLongContextPrompt(0),
      buildLongContextPrompt(1),
      buildLongContextPrompt(2),
    ],
  },
];

function parseArgs(argv) {
  const opts = {
    targets: "new",
    repeats: 3,
    maxTokens: HARD_MAX_TOKENS,
    probeOnly: false,
    skipProbe: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--targets" && argv[i + 1]) {
      opts.targets = argv[++i];
    } else if ((arg === "--repeats" || arg === "--runs") && argv[i + 1]) {
      opts.repeats = Math.max(1, parseInt(argv[++i], 10));
    } else if (arg === "--max-tokens" && argv[i + 1]) {
      const n = parseInt(argv[++i], 10);
      opts.maxTokens = Math.min(HARD_MAX_TOKENS, Math.max(1, n));
    } else if (arg === "--probe-only") {
      opts.probeOnly = true;
    } else if (arg === "--skip-probe") {
      opts.skipProbe = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node bench.mjs [--targets new|all|baseten|cerebras|groq|deepseek] [--repeats 3] [--max-tokens 1000] [--skip-probe] [--probe-only]"
      );
      process.exit(0);
    }
  }
  return opts;
}

function selectTargets(selector) {
  if (selector === "all") return ALL_TARGETS;
  if (selector === "new") return ALL_TARGETS.filter((t) => t.group === "new");
  if (selector === "deepseek") return ALL_TARGETS.filter((t) => t.group === "deepseek");
  const parts = selector.split(",").map((s) => s.trim().toLowerCase());
  return ALL_TARGETS.filter(
    (t) =>
      parts.includes(t.provider.toLowerCase()) ||
      parts.includes(t.group.toLowerCase()) ||
      parts.includes(t.id.toLowerCase()) ||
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

/** Parses Go/HTTP duration strings like "1m26.4s", "45.2s", "622ms", or raw seconds. */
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

async function probeModels(targets, env) {
  const providersNeeded = [...new Set(targets.map((t) => t.provider))];
  for (const pName of providersNeeded) {
    const prov = PROVIDERS[pName];
    const apiKey = env[prov.envKey];
    if (!apiKey) throw new Error(`Missing ${prov.envKey} in ${ENV_PATH} or environment.`);
    const res = await fetch(prov.modelsUrl, {
      headers: { Authorization: prov.authHeader(apiKey) },
    });
    if (!res.ok) {
      throw new Error(`${pName} GET /models failed: HTTP ${res.status} ${await res.text()}`);
    }
    const body = await res.json();
    const list = body.data ?? [];
    const byId = new Map(list.map((m) => [m.id, m]));
    for (const t of targets.filter((x) => x.provider === pName)) {
      const m = byId.get(t.model);
      if (!m) throw new Error(`Model not listed on ${pName}: ${t.model}`);
      if (m.pricing) {
        t.pricing = {
          prompt: Number(m.pricing.prompt ?? t.pricing.prompt),
          completion: Number(m.pricing.completion ?? t.pricing.completion),
          input_cache_read: Number(m.pricing.input_cache_read ?? t.pricing.input_cache_read),
        };
      }
      console.log(
        `  [${pName.padEnd(8)}] ${t.model.padEnd(42)} | ok | in=$${(t.pricing.prompt * 1e6).toFixed(2)}/1M out=$${(t.pricing.completion * 1e6).toFixed(2)}/1M | ${t.reasoningMode}`
      );
    }
  }
}

function calculateCostUsd(target, usage) {
  if (!usage) return 0;
  const rates = target.pricing;
  const promptTokens = usage.prompt_tokens ?? 0;
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? 0;
  const uncachedPromptTokens = Math.max(0, promptTokens - cachedTokens);
  const completionTokens = usage.completion_tokens ?? 0;
  return (
    uncachedPromptTokens * rates.prompt +
    cachedTokens * rates.input_cache_read +
    completionTokens * rates.completion
  );
}

/**
 * Maintains log.txt with:
 *   Line 1: accumulated spending summary (updated in place)
 *   Lines 2+: append-only log, one row per API request (existing rows untouched)
 * Synchronous read+write guarantees atomic updates across concurrent provider workers.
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
    `profile=${entry.profile}`,
    `run=${entry.run}`,
    `model=${entry.model}`,
    `req_id=${entry.requestId || "-"}`,
    `status=${entry.status}`,
    `prompt_tok=${entry.promptTokens}`,
    `cached_tok=${entry.cachedTokens}`,
    `completion_tok=${entry.completionTokens}`,
    `reasoning_tok=${entry.reasoningTokens}`,
    `spec_acc=${entry.specAcceptRate != null ? (entry.specAcceptRate * 100).toFixed(1) + "%" : "-"}`,
    `ttft_ms=${entry.ttftMs != null ? entry.ttftMs.toFixed(1) : "NaN"}`,
    `ttfa_ms=${entry.ttfaMs != null ? entry.ttfaMs.toFixed(1) : "NaN"}`,
    `total_ms=${entry.totalMs.toFixed(1)}`,
    `decode_tps=${entry.decodeTps != null ? entry.decodeTps.toFixed(2) : "NaN"}`,
    `e2e_tps=${entry.e2eTps != null ? entry.e2eTps.toFixed(2) : "NaN"}`,
    `srv_tps=${entry.serverDecodeTps != null ? entry.serverDecodeTps.toFixed(2) : "-"}`,
    `finish=${entry.finishReason || "-"}`,
    `cost_usd=$${entry.costUsd.toFixed(6)}`,
  ].join(" | ");

  const allLines = [firstRow, ...existingRows, requestRow];
  fs.writeFileSync(LOG_PATH, allLines.join("\n") + "\n", "utf8");
  return accumulatedUsd;
}

async function runSingleRequest({ target, apiKey, prompt, maxTokens, kind, profile, run }) {
  const prov = PROVIDERS[target.provider];
  const payload = {
    model: target.model,
    messages: [{ role: "user", content: prompt }],
    stream: true,
    [target.maxTokensField]: maxTokens,
    ...target.extraBody,
  };

  const t0 = performance.now();
  const res = await fetch(prov.chatUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: prov.authHeader(apiKey),
    },
    body: JSON.stringify(payload),
  });

  const requestId =
    res.headers.get("x-baseten-request-id") ??
    res.headers.get("x-request-id") ??
    res.headers.get("inference-id") ??
    "";

  const rlRemTokens = res.headers.get("x-ratelimit-remaining-tokens");
  const rlResetTokens = res.headers.get("x-ratelimit-reset-tokens");
  const retryAfterHdr = res.headers.get("retry-after");

  if (!res.ok) {
    const errText = await res.text();
    const totalMs = performance.now() - t0;
    const timestamp = new Date().toISOString();
    appendRequestLog({
      timestamp,
      kind,
      provider: target.provider,
      profile,
      run,
      model: target.model,
      requestId,
      status: res.status,
      promptTokens: 0,
      cachedTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      specAcceptRate: null,
      ttftMs: null,
      ttfaMs: null,
      totalMs,
      decodeTps: null,
      e2eTps: null,
      serverDecodeTps: null,
      finishReason: `error:${errText.slice(0, 80).replace(/\s+/g, " ")}`,
      costUsd: 0,
    });
    const err = new Error(`HTTP ${res.status} for ${target.id}: ${errText}`);
    err.status = res.status;
    err.retryAfterMs =
      parseDurationMs(retryAfterHdr) ||
      parseDurationMs(rlResetTokens) ||
      0;
    // Also check Groq error message e.g. "Please try again in 42.1s."
    const mRetry = errText.match(/try again in ([0-9.]+(?:ms|s|m))/i);
    if (mRetry) {
      err.retryAfterMs = Math.max(err.retryAfterMs, parseDurationMs(mRetry[1]));
    }
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  let tFirstToken = null;
  let firstTokenCount = 1;
  let tFirstAnswer = null;
  let tokensBeforeAnswer = null;
  let tFinish = null;
  let finishReason = null;
  let responseModel = target.model;
  let lastUsage = null;
  let serverCompletionTimeSec = null;
  let reasoningChunks = 0;
  let reasoningChars = 0;

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return;

    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }

    const now = performance.now();
    if (chunk.model) responseModel = chunk.model;
    if (chunk.usage) lastUsage = chunk.usage;
    if (chunk.x_groq?.usage) lastUsage = chunk.x_groq.usage;
    if (chunk.time_info?.completion_time > 0) {
      serverCompletionTimeSec = chunk.time_info.completion_time;
    } else if (lastUsage?.completion_time > 0) {
      serverCompletionTimeSec = lastUsage.completion_time;
    }

    const choice = chunk.choices?.[0];
    if (choice) {
      const delta = choice.delta ?? {};
      const rText =
        typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0
          ? delta.reasoning_content
          : typeof delta.reasoning === "string" && delta.reasoning.length > 0
            ? delta.reasoning
            : "";
      const cText =
        typeof delta.content === "string" && delta.content.length > 0 ? delta.content : "";

      if (rText.length > 0) {
        reasoningChunks++;
        reasoningChars += rText.length;
        if (tFirstToken === null) {
          tFirstToken = now;
          firstTokenCount = chunk.usage?.completion_tokens ?? 1;
        }
      }

      if (cText.length > 0) {
        if (tFirstToken === null) {
          tFirstToken = now;
          firstTokenCount = chunk.usage?.completion_tokens ?? 1;
        }
        if (tFirstAnswer === null) {
          tFirstAnswer = now;
          if (chunk.usage?.completion_tokens != null) {
            tokensBeforeAnswer = Math.max(0, chunk.usage.completion_tokens - 1);
          }
        }
      }

      if (choice.finish_reason != null) {
        finishReason = choice.finish_reason;
        tFinish = now;
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIdx;
    while ((nlIdx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nlIdx);
      buffer = buffer.slice(nlIdx + 1);
      processLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) processLine(buffer);

  const tEnd = performance.now();
  const effectiveEnd = tFinish ?? tEnd;
  const totalMs = effectiveEnd - t0;
  const ttftMs = tFirstToken !== null ? tFirstToken - t0 : null;
  const ttfaMs = tFirstAnswer !== null ? tFirstAnswer - t0 : null;

  const promptTokens = lastUsage?.prompt_tokens ?? 0;
  const cachedTokens = lastUsage?.prompt_tokens_details?.cached_tokens ?? 0;
  const completionTokens = lastUsage?.completion_tokens ?? 0;

  let reasoningTokens = lastUsage?.completion_tokens_details?.reasoning_tokens ?? 0;
  if (reasoningTokens === 0 && reasoningChars > 0) {
    // Fallback when provider omits reasoning_tokens in usage (e.g. Baseten/Groq gpt-oss-120b)
    if (tokensBeforeAnswer != null && tokensBeforeAnswer > 0) {
      reasoningTokens = tokensBeforeAnswer;
    } else if (reasoningChunks > 0) {
      reasoningTokens = reasoningChunks;
    }
  }

  const acceptedPred = lastUsage?.completion_tokens_details?.accepted_prediction_tokens ?? 0;
  const rejectedPred = lastUsage?.completion_tokens_details?.rejected_prediction_tokens ?? 0;
  const totalPred = acceptedPred + rejectedPred;
  const specAcceptRate = totalPred > 0 ? acceptedPred / totalPred : null;

  // Measure decode throughput from first emitted token to finish so reasoning tokens aren't double-counted.
  let decodeTps = null;
  if (tFirstToken !== null && completionTokens > firstTokenCount) {
    const decodeSec = (effectiveEnd - tFirstToken) / 1000;
    if (decodeSec > 0) {
      decodeTps = (completionTokens - firstTokenCount) / decodeSec;
    }
  }
  const e2eTps = totalMs > 0 ? completionTokens / (totalMs / 1000) : null;
  const serverDecodeTps =
    serverCompletionTimeSec && serverCompletionTimeSec > 0 && completionTokens > 0
      ? completionTokens / serverCompletionTimeSec
      : null;

  const costUsd = calculateCostUsd(target, lastUsage);
  const timestamp = new Date().toISOString();

  const accumulatedUsd = appendRequestLog({
    timestamp,
    kind,
    provider: target.provider,
    profile,
    run,
    model: responseModel,
    requestId,
    status: res.status,
    promptTokens,
    cachedTokens,
    completionTokens,
    reasoningTokens,
    specAcceptRate,
    ttftMs,
    ttfaMs,
    totalMs,
    decodeTps,
    e2eTps,
    serverDecodeTps,
    finishReason,
    costUsd,
  });

  return {
    targetId: target.id,
    provider: target.provider,
    model: responseModel,
    profile,
    requestId,
    promptTokens,
    cachedTokens,
    completionTokens,
    reasoningTokens,
    specAcceptRate,
    ttftMs,
    ttfaMs,
    totalMs,
    decodeTps,
    e2eTps,
    serverDecodeTps,
    finishReason,
    costUsd,
    accumulatedUsd,
    rlRemainingTokens: rlRemTokens != null ? Number(rlRemTokens) : null,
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
    return { n: 0, min: NaN, p25: NaN, p50: NaN, p75: NaN, p90: NaN, max: NaN, mean: NaN, sd: NaN, cv: NaN, iqr: NaN };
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
  return { n, min: sorted[0], p25, p50, p75, p90, max: sorted[n - 1], mean, sd, cv, iqr: p75 - p25 };
}

function fmtStat(s, unit = "") {
  if (s.n === 0) return "n=0";
  return (
    `p50=${s.p50.toFixed(1)}${unit} | mean=${s.mean.toFixed(1)}${unit} ± ${s.sd.toFixed(1)} ` +
    `(CV=${s.cv.toFixed(1)}%, IQR=${s.iqr.toFixed(1)}) | min=${s.min.toFixed(1)} p90=${s.p90.toFixed(1)} max=${s.max.toFixed(1)}`
  );
}

async function runProviderQueue(providerName, providerTargets, trials, opts, env) {
  const prov = PROVIDERS[providerName];
  const apiKey = env[prov.envKey];
  const resultsByTarget = Object.fromEntries(providerTargets.map((t) => [t.id, []]));
  // Track per-model rate limit state (Groq gives each model its own TPM bucket).
  const rlState = Object.fromEntries(
    providerTargets.map((t) => [t.id, { remainingTokens: Infinity, resetAt: 0 }])
  );

  for (const trial of trials) {
    for (const target of providerTargets) {
      const state = rlState[target.id];
      const now = Date.now();
      if (state.remainingTokens < trial.estTokens && state.resetAt > now) {
        const waitMs = state.resetAt - now + 600;
        console.log(
          `  [pace] ${target.id} waiting ${(waitMs / 1000).toFixed(1)}s for TPM reset (rem=${state.remainingTokens}, need~${trial.estTokens})`
        );
        await sleep(waitMs);
        state.remainingTokens = Infinity;
      }

      let attempt = 0;
      while (attempt < 5) {
        attempt++;
        try {
          const r = await runSingleRequest({
            target,
            apiKey,
            prompt: trial.prompt,
            maxTokens: opts.maxTokens,
            kind: "varied",
            profile: trial.profile,
            run: trial.trialNum,
          });
          resultsByTarget[target.id].push(r);
          if (r.rlRemainingTokens != null) {
            state.remainingTokens = r.rlRemainingTokens;
            state.resetAt = Date.now() + (r.rlResetTokensMs || 60_000);
          }
          const srvStr = r.serverDecodeTps != null ? ` srv=${r.serverDecodeTps.toFixed(0)}` : "";
          console.log(
            `  [${String(trial.trialNum).padStart(2)}/${trials.length} ${trial.profile.padEnd(12)}] ${target.id.padEnd(24)} | in=${String(r.promptTokens).padStart(4)} out=${String(r.completionTokens).padStart(4)} think=${String(r.reasoningTokens).padStart(3)} | TTFT=${(r.ttftMs ?? NaN).toFixed(1).padStart(6)}ms TTFA=${(r.ttfaMs ?? NaN).toFixed(1).padStart(6)}ms | dec=${(r.decodeTps ?? NaN).toFixed(1).padStart(6)} e2e=${(r.e2eTps ?? NaN).toFixed(1).padStart(6)}${srvStr} | $${r.costUsd.toFixed(5)}`
          );
          break;
        } catch (err) {
          if (err.status === 429 && attempt < 5) {
            const backoffMs = Math.max(err.retryAfterMs + 1000, 5000 * attempt);
            console.warn(
              `  [${trial.trialNum} ${trial.profile}] ${target.id}: HTTP 429, sleeping ${(backoffMs / 1000).toFixed(1)}s (attempt ${attempt}/5)...`
            );
            await sleep(backoffMs);
            state.remainingTokens = Infinity;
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

  console.log(`=== Step 1: Probing /models for ${targets.length} targets (--targets=${opts.targets}) ===`);
  await probeModels(targets, env);

  if (!opts.skipProbe) {
    console.log("\n=== Step 2: Probing streaming endpoints (max_tokens=48) ===");
    for (const target of targets) {
      const apiKey = env[PROVIDERS[target.provider].envKey];
      const r = await runSingleRequest({
        target,
        apiKey,
        prompt: "Reply with five words confirming readiness.",
        maxTokens: 48,
        kind: "probe",
        profile: "probe",
        run: 0,
      });
      console.log(
        `  [probe] ${target.id.padEnd(24)} | TTFT=${r.ttftMs?.toFixed(1)}ms TTFA=${r.ttfaMs?.toFixed(1)}ms | out=${r.completionTokens} think=${r.reasoningTokens} | finish=${r.finishReason} | $${r.costUsd.toFixed(6)}`
      );
    }
  }

  if (opts.probeOnly) {
    console.log(`\nProbe complete. Log updated at ${LOG_PATH}`);
    return;
  }

  // Build identical trial sequence (4 profiles x repeats) shared across all providers.
  const trials = [];
  let trialNum = 0;
  for (let rep = 0; rep < opts.repeats; rep++) {
    for (const profile of PROMPT_PROFILES) {
      trialNum++;
      const basePrompt = profile.prompts[rep % profile.prompts.length];
      const nonce = crypto.randomBytes(4).toString("hex");
      trials.push({
        trialNum,
        profile: profile.name,
        estTokens: profile.estTokens,
        prompt: `[Trial ${trialNum}-${nonce}]\n${basePrompt}`,
      });
    }
  }

  console.log(
    `\n=== Step 3: Running Varied-Prompt Benchmark (${PROMPT_PROFILES.length} profiles x ${opts.repeats} repeats = ${trials.length} runs/target, max_tokens=${opts.maxTokens}) ===`
  );

  // Run providers concurrently (each provider runs its own models sequentially with proper pacing).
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

  console.log("\n=== Overall Variance Summary (Current Run) ===");
  for (const target of targets) {
    const rows = resultsByTarget[target.id] ?? [];
    const ttft = summarize(rows.map((r) => r.ttftMs));
    const ttfa = summarize(rows.map((r) => r.ttfaMs));
    const decode = summarize(rows.map((r) => r.decodeTps));
    const e2e = summarize(rows.map((r) => r.e2eTps));
    const srv = summarize(rows.map((r) => r.serverDecodeTps));
    const avgThink =
      rows.length > 0 ? rows.reduce((s, r) => s + r.reasoningTokens, 0) / rows.length : 0;
    const cost = rows.reduce((s, r) => s + r.costUsd, 0);

    console.log(`\nTarget: ${target.id} (${target.model}) [n=${rows.length}, avg_think=${avgThink.toFixed(1)}, cost=$${cost.toFixed(6)}]`);
    console.log(`  TTFT (ms)      : ${fmtStat(ttft, "ms")}`);
    console.log(`  TTFA (ms)      : ${fmtStat(ttfa, "ms")}`);
    console.log(`  Decode (tok/s) : ${fmtStat(decode)}`);
    console.log(`  E2E (tok/s)    : ${fmtStat(e2e)}`);
    if (srv.n > 0) console.log(`  Server (tok/s) : ${fmtStat(srv)}`);
  }

  console.log("\n=== Per-Profile Breakdown ===");
  for (const profile of PROMPT_PROFILES) {
    console.log(`\nProfile: ${profile.name} (${profile.description})`);
    for (const target of targets) {
      const rows = (resultsByTarget[target.id] ?? []).filter((r) => r.profile === profile.name);
      const ttfa = summarize(rows.map((r) => r.ttfaMs));
      const decode = summarize(rows.map((r) => r.decodeTps));
      const avgIn = rows.length ? rows.reduce((s, r) => s + r.promptTokens, 0) / rows.length : 0;
      const avgThink = rows.length ? rows.reduce((s, r) => s + r.reasoningTokens, 0) / rows.length : 0;
      console.log(
        `  ${target.id.padEnd(24)} (n=${rows.length}, in≈${avgIn.toFixed(0)}, think≈${avgThink.toFixed(0)}) | TTFA: ${fmtStat(ttfa, "ms")} | Dec: ${fmtStat(decode)}`
      );
    }
  }

  const firstLine = fs.existsSync(LOG_PATH) ? fs.readFileSync(LOG_PATH, "utf8").split("\n")[0] : "";
  console.log(`\nLog summary: ${firstLine}`);
  console.log(`Log file: ${LOG_PATH}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
