# Multi-Provider LLM Speed & Variance Report
**Providers:** Cerebras · Baseten · Groq  
**Models:** GPT-OSS 120B · Qwen 3.8 27B · Inkling 2 Small · DeepSeek V4.1 Flash (1214-Fast · 1017-Fast · 1017)  
**Test Dates:** 2026-12-09 (initial 7 models) · 2026-12-16 (`inkling-2-small`, `DeepSeek-V4.1-Flash-1214-Fast`) | **Script:** [`bench.mjs`](./bench.mjs) | **Raw Log:** [`log.txt`](./log.txt)

---

## Quick Decision Guide — Pick Your Fastest Provider

| If your priority is… | Winner | Median Speed | Why |
| :--- | :--- | :--- | :--- |
| **Fastest overall & long outputs (decode / E2E)** | **Cerebras** (`gpt-oss-120b` / `qwen-3.8-27b`) | **1,879–1,962 tok/s** decode · **1,314–1,346 tok/s** E2E | **1.5×–7.2× faster** end-to-end than every other model; finishes 1,000 tokens in **~0.5–0.75 s** |
| **Lowest Time to First Answer (TTFA), short or 5k-token prompts** | **Baseten** (`DeepSeek-V4.1-Flash-1214-Fast`) | **96 ms** overall (132 ms p90) · **133 ms** at 5k input tok | Fastest first token overall and at 5k input (**2.1×–2.8× faster TTFA** than Cerebras at 5k input, **4.8×–6.7× faster** than Groq), plus **+20% faster** decode and **17% cheaper** than `1017-Fast` |
| **Lowest-latency Cerebras / cheapest Cerebras input** | **Cerebras** (`inkling-2-small`) | **115 ms** TTFA · **1,167 tok/s** decode (**~2,000 tok/s** code/JSON) | **38–39% lower TTFA** than other Cerebras models and lowest Cerebras input price (\$0.19 / \$1.50 per 1M); ranks **#3 E2E overall** (**876 tok/s**) |
| **Fastest GPT-OSS 120B** | **Cerebras** (`gpt-oss-120b`) | **189 ms** TTFA · **1,879 tok/s** decode | **4.0× faster** than Groq (474 tok/s) and **8.9× faster** than Baseten (211 tok/s) |
| **Fastest Qwen 3.8 27B** | **Cerebras** (`qwen-3.8-27b`) | **184 ms** TTFA · **1,962 tok/s** decode | **4.5× faster** than Groq (439 tok/s) and **2.7× cheaper** on output (\$1.49 vs \$4.00/1M) |
| **Cheapest GPT-OSS 120B + steady low TTFA** | **Baseten** (`openai/gpt-oss-120b`) | **190 ms** TTFA · **211 tok/s** decode | Lowest price (\$0.10 / \$0.50 per 1M), tightest variance (11% decode CV), 178 ms TTFA even at 4.5k input |

---

## 1. Master Leaderboard (Identical 12-Trial Varied Suite per Model)

All 9 models ran the **same 4 prompt profiles × 3 interleaved repeats = 12 runs/model** (`max_tokens: 1000`, uncached unique prefixes, lowest possible reasoning level: turned completely off with 0 thinking tokens on Qwen 3.8, Inkling 2 Small, and DeepSeek V4.1 Flash; minimum `low` for GPT-OSS 120B). Sorted by **Median E2E Throughput**:

| Rank | Provider | Model | TTFA p50 (ms) | TTFA p90 (ms) | Decode p50 (tok/s) | Decode CV | E2E p50 (tok/s) | Price (In / Out per 1M) |
| :---: | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| **1** | **Cerebras** | `gpt-oss-120b` | 188.5 | 363.6 | **1,878.6** *(2,059 srv)* | 32.4% | **1,346.2** | \$0.35 / \$0.75 |
| **2** | **Cerebras** | `qwen-3.8-27b` | 184.3 | 390.3 | **1,961.7** *(1,952 srv)* | 27.9% | **1,314.4** | \$0.99 / \$1.49 |
| **3** | **Cerebras** | `inkling-2-small` | 114.5 | 282.5 | **1,167.0** *(1,143 srv)* | 43.2% | **876.4** | \$0.19 / \$1.50 |
| **4** | **Baseten** | `DeepSeek-V4.1-Flash-1214-Fast` | **96.0** | **132.4** | **830.2** | 35.1% | **766.1** | \$0.50 / \$2.00 |
| **5** | **Baseten** | `DeepSeek-V4.1-Flash-1017-Fast` | 98.0 | 182.7 | **691.0** | 44.4% | **636.9** | \$0.60 / \$2.40 |
| **6** | **Groq** | `openai/gpt-oss-120b` | 336.3 | 630.3 | **474.2** *(474 srv)* | 16.3% | **406.3** | \$0.33 / \$0.71 |
| **7** | **Groq** | `qwen/qwen3.8-27b` | 356.5 | 879.1 | **438.6** *(438 srv)* | 25.3% | **286.2** | \$0.80 / \$4.00 |
| **8** | **Baseten** | `openai/gpt-oss-120b` | 189.7 | 328.9 | **210.7** | **11.3%** | **206.2** | \$0.10 / \$0.50 |
| **9** | **Baseten** | `DeepSeek-V4.1-Flash-1017` | 433.4 | 826.2 | **197.1** | 23.2% | **186.3** | \$0.30 / \$1.20 |

> **Visual Throughput Scale (Median E2E tok/s, 1,000-token output):**
> ```
> Cerebras · gpt-oss-120b            ████████████████████████████  1,346 tok/s
> Cerebras · qwen-3.8-27b            ███████████████████████████   1,314 tok/s
> Cerebras · inkling-2-small         ██████████████████              876 tok/s
> Baseten  · DeepSeek-V4.1-1214-Fast ████████████████                766 tok/s
> Baseten  · DeepSeek-V4.1-1017-Fast █████████████                   637 tok/s
> Groq     · gpt-oss-120b            ████████                        406 tok/s
> Groq     · qwen3.8-27b             ██████                          286 tok/s
> Baseten  · gpt-oss-120b            ████                            206 tok/s
> Baseten  · DeepSeek-V4.1-1017-Std  ████                            186 tok/s
> ```
>
> **Visual Latency Scale (Median TTFA ms — shorter is better):**
> ```
> Baseten  · DeepSeek-V4.1-1214-Fast █████                            96 ms
> Baseten  · DeepSeek-V4.1-1017-Fast █████                            98 ms
> Cerebras · inkling-2-small         ██████                          115 ms
> Cerebras · qwen-3.8-27b            █████████                       184 ms
> Cerebras · gpt-oss-120b            █████████                       189 ms
> Baseten  · gpt-oss-120b            █████████                       190 ms  (TTFT: 110 ms)
> Groq     · gpt-oss-120b            █████████████████               336 ms  (TTFT: 291 ms)
> Groq     · qwen3.8-27b             ██████████████████              356 ms
> Baseten  · DeepSeek-V4.1-1017-Std  ██████████████████████          433 ms
> ```

---

## 2. Head-to-Head Comparisons (Same Model / Family)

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

### C. DeepSeek V4.1 Flash (Baseten only, `reasoning_effort: "none"`, 0 thinking tokens)

| Variant | Varied Suite (n=12) TTFA / Decode / E2E p50 | TTFA p90 / 5k-Input TTFA | Initial Baseline (n=5) TTFA / Decode / E2E p50 | Cost (In / Out / 1M) |
| :--- | :--- | ---: | :--- | :---: |
| **DeepSeek-V4.1-Flash-1214-Fast** | **96.0 ms** · **830.2 tok/s** · **766.1 tok/s** | **132.4 ms** / **132.9 ms** | — *(added 2026-12-16)* | **\$0.50 / \$2.00** |
| **DeepSeek-V4.1-Flash-1017-Fast** | 98.0 ms · 691.0 tok/s · 636.9 tok/s | 182.7 ms / 179.3 ms | **81.6 ms** · **1,017.5 tok/s** · **940.4 tok/s** | \$0.60 / \$2.40 |
| **DeepSeek-V4.1-Flash-1017** | 433.4 ms · 197.1 tok/s · 186.3 tok/s | 826.2 ms / 465.4 ms | 463.2 ms · 189.4 tok/s · 174.6 tok/s | \$0.30 / \$1.20 |

*1214-Fast vs 1017-Fast:* The new `1214-Fast` endpoint is **+20.1% faster** in median decode (830 vs 691 tok/s), **+20.3% faster** in median E2E (766 vs 637 tok/s), **28% tighter** on TTFA p90 (132 vs 183 ms), **26% faster** on 5k-token prefill (133 vs 179 ms), and **17% cheaper** (\$0.50 / \$2.00 vs \$0.60 / \$2.40 per 1M; cached input \$0.01/1M).

### D. Inkling 2 Small (Cerebras only, `reasoning_effort: "none"`, 0 thinking tokens)

| Model | Reasoning Control | TTFA p50 (p90) | 5k-Input TTFA | Decode p50 (Min–Max) | Server Decode p50 | E2E p50 | Cost (In / Out / 1M) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| **`inkling-2-small`** | `reasoning_effort: "none"` | **114.5 ms** (282.5) | **284.1 ms** | **1,167.0** (865–2,791) | **1,142.8** | **876.4** | **\$0.19** / \$1.50 |

*Where it fits on Cerebras:* Compared with Cerebras's `gpt-oss-120b` and `qwen-3.8-27b`, `inkling-2-small` delivers **38–39% lower median TTFA** (114.5 vs 184–189 ms), **16–24% faster 5k-token prefill** (284 vs 338–374 ms), and the **lowest input token price on Cerebras** (\$0.19/1M vs \$0.35–\$0.99/1M), while matching ~2,000+ tok/s on code/JSON and running ~900–1,000 tok/s on prose and long-context analysis.

---

## 3. Performance by Workload Profile (Median TTFA & Decode tok/s)

Each cell shows **TTFA p50** / **Decode p50** *(within-profile Decode CV)* across 3 uncached repeats:

| Provider · Model | `short_prose` (~50–120 in) | `short_code` (~55–125 in) | `short_json` (~60–130 in) | `long_context` (~4.5k–5.6k in) |
| :--- | :--- | :--- | :--- | :--- |
| **Cerebras · `gpt-oss-120b`** | 179 ms / **1,690 tok/s** *(3%)* | 134 ms / **2,246 tok/s** *(26%)* | 167 ms / **2,558 tok/s** *(20%)* | 374 ms / **1,847 tok/s** *(54%)* |
| **Cerebras · `qwen-3.8-27b`** | 186 ms / **1,528 tok/s** *(11%)* | 110 ms / **2,168 tok/s** *(8%)* | 151 ms / **2,710 tok/s** *(6%)* | 338 ms / **1,949 tok/s** *(40%)* |
| **Cerebras · `inkling-2-small`** | 103 ms / 892 tok/s *(8%)* | 115 ms / 2,036 tok/s *(34%)* | 107 ms / 1,949 tok/s *(23%)* | 284 ms / 1,012 tok/s *(17%)* |
| **Baseten · `DeepSeek-V4.1-1214-Fast`** | **83 ms** / 447 tok/s *(31%)* | 91 ms / 1,277 tok/s *(17%)* | 102 ms / 888 tok/s *(9%)* | **133 ms** / 641 tok/s *(28%)* |
| **Baseten · `DeepSeek-V4.1-1017-Fast`** | 148 ms / 673 tok/s *(19%)* | **78 ms** / 1,414 tok/s *(40%)* | **89 ms** / 485 tok/s *(19%)* | 179 ms / 1,044 tok/s *(9%)* |
| **Groq · `gpt-oss-120b`** | 327 ms / 473 tok/s *(2%)* | 267 ms / 475 tok/s *(28%)* | 339 ms / 442 tok/s *(22%)* | 632 ms / 476 tok/s *(0.4%)* |
| **Groq · `qwen3.8-27b`** | 344 ms / 296 tok/s *(7%)* | 266 ms / 452 tok/s *(2%)* | 369 ms / 425 tok/s *(45%)* | 889 ms / 453 tok/s *(14%)* |
| **Baseten · `gpt-oss-120b`** | 195 ms / 231 tok/s *(18%)* | 272 ms / 208 tok/s *(3%)* | 181 ms / 216 tok/s *(7%)* | 178 ms / 209 tok/s *(15%)* |
| **Baseten · `DeepSeek-V4.1-1017-Std`** | 366 ms / 143 tok/s *(5%)* | 401 ms / 228 tok/s *(16%)* | 562 ms / 250 tok/s *(7%)* | 465 ms / 187 tok/s *(1%)* |

---

## 4. Variance, Reliability & Gotchas

1. **Cerebras — Blistering speed, strong workload sensitivity:**
   - Throughput scales sharply with output predictability: `gpt-oss-120b` / `qwen-3.8-27b` climb from `short_prose` (~1,528–1,690 tok/s) → `short_code` (~2,168–2,246 tok/s) → `short_json` (**2,558–2,710 tok/s**, peaking at **2,947 tok/s**).
   - **`inkling-2-small` bimodal throughput & early stops:** Lowest TTFA on Cerebras (**114.5 ms** overall, **284 ms** at 5.3k input with 3% CV) and **zero client-side streaming pauses** (client decode CV 43.2% matches server decode CV 43.3%). Throughput splits cleanly by task: `short_code` (**2,036 tok/s**) and `short_json` (**1,949 tok/s**, peaking at **2,791 tok/s** / 2,118 E2E) run ~2× faster than `short_prose` (**892 tok/s**, 8% CV) and `long_context` (**1,012 tok/s**, 17% CV). Note that `inkling-2-small` naturally finished under 1,000 tokens (`finish=stop`) on 3 of 12 trials (`238`, `253`, and `394` tokens), which lowers E2E throughput on those shorter completions.
   - **Network/streaming pauses vs server speed:** On `long_context`, both `gpt-oss-120b` and `qwen-3.8-27b` had 1 trial each with a client-visible mid-stream pause (`gpt-oss-120b` 540 tok/s client vs 1,700+ server; `qwen-3.8-27b` 853 tok/s client vs 1,700 tok/s server). Their server-side decode CV was much tighter (**21–23%**).
   - **Zero rate-limit errors** (1,000 RPM / 500k TPM on `gpt-oss-120b`; 450 RPM / 150k TPM on `qwen-3.8-27b`; 750 RPM / 150k TPM on `inkling-2-small`).

2. **Baseten — Best TTFA & prefill scaling, mixed decode consistency:**
   - **Prefill star:** At **4.5k–5k uncached input tokens**, `DeepSeek-V4.1-1214-Fast` sets a new low at **133 ms** (11% CV), ahead of `gpt-oss-120b` (**178 ms**, 4% CV) and `DeepSeek-V4.1-1017-Fast` (**179 ms**, 4% CV)—beating Cerebras (284–374 ms) by **2.1×–2.8×** and Groq (632–889 ms) by **4.8×–6.7×**.
   - **`DeepSeek-V4.1-1214-Fast` (35.1% decode CV) vs `1017-Fast` (44.4% decode CV):** `1214-Fast` tightened overall variance, nearly doubled `short_json` decode (**888 tok/s**, 9% CV, 64–81% spec acceptance vs 485 tok/s on `1017-Fast`), and kept `short_code` fast (**1,277 tok/s**, 17% CV, peaking at 1,382 tok/s), while `short_prose` (447 tok/s, 22–25% spec acceptance) and `long_context` (641 tok/s, 38–43% spec acceptance) trailed `1017-Fast` (673 and 1,044 tok/s). Zero 429 errors (120 RPM / 2M TPM).
   - **Baseten `gpt-oss-120b` & `DeepSeek-Std`** have the lowest within-profile decode variance (**1–18% CV**) and **zero 429 errors**, though `DeepSeek-Std` has noisy TTFA (52% CV, 242–1,109 ms).

3. **Groq — Rock-solid server decode on GPT-OSS, noisy TTFA & strict free-tier TPM:**
   - `groq:gpt-oss-120b` had extraordinary server-side decode consistency (**474.4 tok/s median, 0.66% CV** across all 12 varied trials!), though TTFA was higher (**336 ms** overall, **632 ms** at 4.5k input).
   - `groq:qwen3.8-27b` showed high TTFA variance (**84% CV**, 154–1,641 ms) and slower prose decode (296 tok/s vs 452 tok/s on code), plus one early short-stop completion (`123` tokens on trial 2).
   - **Rate limits hit:** The Groq API key is on an **8,000 TPM/model** tier, which triggered **8 HTTP 429 cooldowns** on `qwen/qwen3.8-27b` (all auto-retried cleanly). Upgrading to Groq's Developer tier raises limits to 250k+ TPM.

---

## 5. Accumulated Spending (`log.txt` Row 1)

All 135 requests (9 probes, 10 baseline DeepSeek runs, 108 varied-suite runs, and 8 Groq 429 retries) are logged append-only in [`log.txt`](./log.txt):

| Provider | Model | Successful / Total Reqs | Estimated Spend (USD) |
| :--- | :--- | ---: | ---: |
| **Baseten** | `deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast` | 18 / 18 | \$0.050206 |
| **Baseten** | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | 18 / 18 | \$0.025156 |
| **Baseten** | `deepseek-ai/DeepSeek-V4.1-Flash-1214-Fast` | 13 / 13 | \$0.031772 |
| **Baseten** | `openai/gpt-oss-120b` | 13 / 13 | \$0.007497 |
| **Cerebras** | `gpt-oss-120b` | 13 / 13 | \$0.014166 |
| **Cerebras** | `qwen-3.8-27b` | 13 / 13 | \$0.033638 |
| **Cerebras** | `inkling-2-small` | 13 / 13 | \$0.017995 |
| **Groq** | `openai/gpt-oss-120b` | 13 / 13 | \$0.013419 |
| **Groq** | `qwen/qwen3.8-27b` | 13 / 21 *(8 × 429)* | \$0.055222 |
| **Total** | **All 3 Providers / 9 Models** | **127 / 135** | **\$0.249069** |

*(Groq and Cerebras costs are estimated using published pay-as-you-go rates; Baseten costs use live `/v1/models` pricing.)*
