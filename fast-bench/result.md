# Multi-Provider LLM Speed & Variance Report
**Providers:** Cerebras · Baseten · Groq  
**Models:** GPT-OSS 120B · Qwen 3.8 27B · DeepSeek V4.1 Flash 1017 (Fast & Standard)  
**Test Date:** 2026-12-09 | **Script:** [`bench.mjs`](./bench.mjs) | **Raw Log:** [`log.txt`](./log.txt)

---

## Quick Decision Guide — Pick Your Fastest Provider

| If your priority is… | Winner | Median Speed | Why |
| :--- | :--- | :--- | :--- |
| **Fastest overall & long outputs (decode / E2E)** | **Cerebras** (`gpt-oss-120b` / `qwen-3.8-27b`) | **1,879–1,962 tok/s** decode · **1,314–1,346 tok/s** E2E | **2.1×–7.2× faster** end-to-end than every other provider; finishes 1,000 tokens in **~0.5–0.75 s** |
| **Lowest Time to First Answer (TTFA), short or 5k-token prompts** | **Baseten** (`DeepSeek-V4.1-Flash-1017-Fast`) | **98 ms** overall · **179 ms** at 5k input tok | Fastest first token by far (**~2× faster TTFA** than Cerebras at 5k input, **3.5–5× faster** than Groq) |
| **Fastest GPT-OSS 120B** | **Cerebras** (`gpt-oss-120b`) | **189 ms** TTFA · **1,879 tok/s** decode | **4.0× faster** than Groq (474 tok/s) and **8.9× faster** than Baseten (211 tok/s) |
| **Fastest Qwen 3.8 27B** | **Cerebras** (`qwen-3.8-27b`) | **184 ms** TTFA · **1,962 tok/s** decode | **4.5× faster** than Groq (439 tok/s) and **2.7× cheaper** on output (\$1.49 vs \$4.00/1M) |
| **Cheapest GPT-OSS 120B + steady low TTFA** | **Baseten** (`openai/gpt-oss-120b`) | **190 ms** TTFA · **211 tok/s** decode | Lowest price (\$0.10 / \$0.50 per 1M), tightest variance (11% decode CV), 178 ms TTFA even at 4.5k input |

---

## 1. Master Leaderboard (Identical 12-Trial Varied Suite per Model)

All 7 models ran the **same 4 prompt profiles × 3 interleaved repeats = 12 runs/model** (`max_tokens: 1000`, uncached unique prefixes, reasoning turned off or set to minimum `low` for GPT-OSS 120B). Sorted by **Median E2E Throughput**:

| Rank | Provider | Model | TTFA p50 (ms) | TTFA p90 (ms) | Decode p50 (tok/s) | Decode CV | E2E p50 (tok/s) | Price (In / Out per 1M) |
| :---: | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| **1** | **Cerebras** | `gpt-oss-120b` | 188.5 | 363.6 | **1,878.6** *(2,059 srv)* | 32.4% | **1,346.2** | \$0.35 / \$0.75 |
| **2** | **Cerebras** | `qwen-3.8-27b` | 184.3 | 390.3 | **1,961.7** *(1,952 srv)* | 27.9% | **1,314.4** | \$0.99 / \$1.49 |
| **3** | **Baseten** | `DeepSeek-V4.1-Flash-1017-Fast` | **98.0** | **182.7** | **691.0** | 44.4% | **636.9** | \$0.60 / \$2.40 |
| **4** | **Groq** | `openai/gpt-oss-120b` | 336.3 | 630.3 | **474.2** *(474 srv)* | 16.3% | **406.3** | \$0.33 / \$0.71 |
| **5** | **Groq** | `qwen/qwen3.8-27b` | 356.5 | 879.1 | **438.6** *(438 srv)* | 25.3% | **286.2** | \$0.80 / \$4.00 |
| **6** | **Baseten** | `openai/gpt-oss-120b` | 189.7 | 328.9 | **210.7** | **11.3%** | **206.2** | \$0.10 / \$0.50 |
| **7** | **Baseten** | `DeepSeek-V4.1-Flash-1017` | 433.4 | 826.2 | **197.1** | 23.2% | **186.3** | \$0.30 / \$1.20 |

> **Visual Throughput Scale (Median E2E tok/s, 1,000-token output):**
> ```
> Cerebras · gpt-oss-120b           ████████████████████████████  1,346 tok/s
> Cerebras · qwen-3.8-27b           ███████████████████████████   1,314 tok/s
> Baseten  · DeepSeek-V4.1-Fast     █████████████                   637 tok/s
> Groq     · gpt-oss-120b           ████████                        406 tok/s
> Groq     · qwen3.8-27b            ██████                          286 tok/s
> Baseten  · gpt-oss-120b           ████                            206 tok/s
> Baseten  · DeepSeek-V4.1-Std      ████                            186 tok/s
> ```
>
> **Visual Latency Scale (Median TTFA ms — shorter is better):**
> ```
> Baseten  · DeepSeek-V4.1-Fast     █████                            98 ms
> Cerebras · qwen-3.8-27b           █████████                       184 ms
> Cerebras · gpt-oss-120b           █████████                       189 ms
> Baseten  · gpt-oss-120b           █████████                       190 ms  (TTFT: 110 ms)
> Groq     · gpt-oss-120b           █████████████████               336 ms  (TTFT: 291 ms)
> Groq     · qwen3.8-27b            ██████████████████              356 ms
> Baseten  · DeepSeek-V4.1-Std      ██████████████████████          433 ms
> ```

---

## 2. Head-to-Head Comparisons (Same Model Across Providers)

### A. GPT-OSS 120B (`reasoning_effort: "low"` — minimum supported by architecture)

| Provider | TTFT p50 | TTFA p50 | Avg Think Tok | Decode p50 (Min–Max) | E2E p50 | Speed vs Baseten | Cost (In / Out / 1M) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **Cerebras** | 188.5 ms | **188.5 ms** | 15.1 | **1,878.6** (540–2,947) | **1,346.2** | **8.9×** decode / **6.5×** E2E | \$0.35 / \$0.75 |
| **Groq** | 290.7 ms | 336.3 ms | 13.6 | **474.2** (277–480) | **406.3** | **2.3×** decode / **2.0×** E2E | \$0.33 / \$0.71 |
| **Baseten** | **110.2 ms** | 189.7 ms | 20.3 | **210.7** (176–264) | **206.2** | 1.0× | **\$0.10 / \$0.50** |

*Note on GPT-OSS reasoning:* Harmony-format GPT-OSS 120B cannot disable reasoning completely (`reasoning_effort: "none"` returns HTTP 400 on Cerebras and Groq, and still emits reasoning on Baseten). At `"low"`, it emits ~14–20 thinking tokens before the first answer token—adding only **~0–10 ms** on Cerebras, **~45 ms** on Groq, and **~80 ms** on Baseten.

### B. Qwen 3.8 27B (Reasoning completely OFF — 0 thinking tokens)

| Provider | Reasoning Control | TTFA p50 (p90) | Decode p50 (Min–Max) | E2E p50 | Speed vs Groq | Cost (In / Out / 1M) |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: |
| **Cerebras** | `disable_reasoning: true` | **184.3 ms** (390.3) | **1,961.7** (853–2,759) | **1,314.4** | **4.5×** decode / **4.6×** E2E | \$0.99 / **\$1.49** |
| **Groq** | `reasoning_effort: "none"` | 356.5 ms (879.1) | **438.6** (172–470) | **286.2** | 1.0× | **\$0.80** / \$4.00 |

### C. DeepSeek V4.1 Flash 1017 (Baseten only, `reasoning_effort: "none"`, 0 thinking tokens)

| Variant | Varied Suite (n=12) TTFA / Decode / E2E p50 | Initial Baseline (n=5) TTFA / Decode / E2E p50 | Cost (In / Out / 1M) |
| :--- | :--- | :--- | :---: |
| **DeepSeek-V4.1-Flash-1017-Fast** | **98.0 ms** · **691.0 tok/s** · **636.9 tok/s** | **81.6 ms** · **1,017.5 tok/s** · **940.4 tok/s** | \$0.60 / \$2.40 |
| **DeepSeek-V4.1-Flash-1017** | 433.4 ms · 197.1 tok/s · 186.3 tok/s | 463.2 ms · 189.4 tok/s · 174.6 tok/s | \$0.30 / \$1.20 |

---

## 3. Performance by Workload Profile (Median TTFA & Decode tok/s)

Each cell shows **TTFA p50** / **Decode p50** *(within-profile Decode CV)* across 3 uncached repeats:

| Provider · Model | `short_prose` (~50–120 in) | `short_code` (~55–125 in) | `short_json` (~60–130 in) | `long_context` (~4.5k–5.6k in) |
| :--- | :--- | :--- | :--- | :--- |
| **Cerebras · `gpt-oss-120b`** | 179 ms / **1,690 tok/s** *(3%)* | 134 ms / **2,246 tok/s** *(26%)* | 167 ms / **2,558 tok/s** *(20%)* | 374 ms / **1,847 tok/s** *(54%)* |
| **Cerebras · `qwen-3.8-27b`** | 186 ms / **1,528 tok/s** *(11%)* | 110 ms / **2,168 tok/s** *(8%)* | 151 ms / **2,710 tok/s** *(6%)* | 338 ms / **1,949 tok/s** *(40%)* |
| **Baseten · `DeepSeek-V4.1-Fast`** | **148 ms** / 673 tok/s *(19%)* | **78 ms** / 1,414 tok/s *(40%)* | **89 ms** / 485 tok/s *(19%)* | 179 ms / 1,044 tok/s *(9%)* |
| **Groq · `gpt-oss-120b`** | 327 ms / 473 tok/s *(2%)* | 267 ms / 475 tok/s *(28%)* | 339 ms / 442 tok/s *(22%)* | 632 ms / 476 tok/s *(0.4%)* |
| **Groq · `qwen3.8-27b`** | 344 ms / 296 tok/s *(7%)* | 266 ms / 452 tok/s *(2%)* | 369 ms / 425 tok/s *(45%)* | 889 ms / 453 tok/s *(14%)* |
| **Baseten · `gpt-oss-120b`** | 195 ms / 231 tok/s *(18%)* | 272 ms / 208 tok/s *(3%)* | 181 ms / 216 tok/s *(7%)* | **178 ms** / 209 tok/s *(15%)* |
| **Baseten · `DeepSeek-V4.1-Std`** | 366 ms / 143 tok/s *(5%)* | 401 ms / 228 tok/s *(16%)* | 562 ms / 250 tok/s *(7%)* | 465 ms / 187 tok/s *(1%)* |

---

## 4. Variance, Reliability & Gotchas

1. **Cerebras — Blistering speed, moderate client-side variance:**
   - Throughput scales sharply with output predictability: `short_prose` (~1,528–1,690 tok/s) → `short_code` (~2,168–2,246 tok/s) → `short_json` (**2,558–2,710 tok/s**, peaking at **2,947 tok/s**).
   - **Network/streaming pauses vs server speed:** On `long_context`, both Cerebras models had 1 trial each with a client-visible mid-stream pause (`gpt-oss-120b` 540 tok/s client vs 1,700+ server; `qwen-3.8-27b` 853 tok/s client vs 1,700 tok/s server). Server-side decode CV was much tighter (**21–23%**).
   - **Zero rate-limit errors** (1,000 RPM / 500k TPM on `gpt-oss-120b`; 450 RPM / 150k TPM on `qwen-3.8-27b`).

2. **Baseten — Best TTFA & prefill scaling, mixed decode consistency:**
   - **Prefill star:** At **4.5k–5k uncached input tokens**, both `DeepSeek-V4.1-Fast` (**179 ms**, 4% CV) and `gpt-oss-120b` (**178 ms**, 4% CV) beat Cerebras (~338–374 ms) by **~2×** and Groq (~632–889 ms) by **3.5–5×**.
   - **DeepSeek-V4.1-Fast variance (44.4% decode CV):** Hits **1,044–1,560 tok/s** on code and long-context analysis, but drops to **431–617 tok/s** on raw `short_json` (despite 68% speculative acceptance) and shows occasional single-request load/fallback dips (334 tok/s and 662 tok/s).
   - **Baseten `gpt-oss-120b` & `DeepSeek-Std`** have the lowest within-profile decode variance (**1–18% CV**) and **zero 429 errors**, though `DeepSeek-Std` has noisy TTFA (52% CV, 242–1,109 ms).

3. **Groq — Rock-solid server decode on GPT-OSS, noisy TTFA & strict free-tier TPM:**
   - `groq:gpt-oss-120b` had extraordinary server-side decode consistency (**474.4 tok/s median, 0.66% CV** across all 12 varied trials!), though TTFA was higher (**336 ms** overall, **632 ms** at 4.5k input).
   - `groq:qwen3.8-27b` showed high TTFA variance (**84% CV**, 154–1,641 ms) and slower prose decode (296 tok/s vs 452 tok/s on code), plus one early short-stop completion (`123` tokens on trial 2).
   - **Rate limits hit:** The Groq API key is on an **8,000 TPM/model** tier, which triggered **8 HTTP 429 cooldowns** on `qwen/qwen3.8-27b` (all auto-retried cleanly). Upgrading to Groq's Developer tier raises limits to 250k+ TPM.

---

## 5. Accumulated Spending (`log.txt` Row 1)

All 109 requests (probes, 10 baseline DeepSeek runs, 84 varied-suite runs, and 8 Groq 429 retries) are logged append-only in [`log.txt`](./log.txt):

| Provider | Model | Successful / Total Reqs | Estimated Spend (USD) |
| :--- | :--- | ---: | ---: |
| **Baseten** | `deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast` | 18 / 18 | \$0.050206 |
| **Baseten** | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | 18 / 18 | \$0.025156 |
| **Baseten** | `openai/gpt-oss-120b` | 13 / 13 | \$0.007497 |
| **Cerebras** | `gpt-oss-120b` | 13 / 13 | \$0.014166 |
| **Cerebras** | `qwen-3.8-27b` | 13 / 13 | \$0.033638 |
| **Groq** | `openai/gpt-oss-120b` | 13 / 13 | \$0.013419 |
| **Groq** | `qwen/qwen3.8-27b` | 13 / 21 *(8 × 429)* | \$0.055222 |
| **Total** | **All 3 Providers / 7 Models** | **101 / 109** | **\$0.199303** |

*(Groq and Cerebras costs are estimated using published pay-as-you-go rates; Baseten costs use live `/v1/models` pricing.)*
