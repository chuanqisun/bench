# Multi-Provider Decision & Extraction Model Latency Report
**Providers:** Jev (TypeSafe) · Baseten · Cloudflare Workers AI · Google Gemini  
**Decision Models (9):** `jev-1.16` (`jev-1.16.0`) · `joey-1` · `elephant-1` · `groundhog-1` · `mammoth-1` · `bison-1` · `clef-2` · `clef-flash` · `gemini-decision-2`  
**Extraction Models (2):** `clairic` · `clairic-flash` *(Cloudflare Workers AI)*  
**Test Date:** 2026-12-17 | **Script:** [`bench.mjs`](./bench.mjs) | **Raw Log:** [`log.txt`](./log.txt)

---

## Quick Decision Guide — Pick Your Fastest Endpoint

| If your priority is… | Winner | Median Latency (Tiny / Medium) | Why |
| :--- | :--- | :--- | :--- |
| **Fastest decision model overall (tiny & medium)** | **Jev** (`jev-1.16.0`) | **90.6 ms** / **87.3 ms** *(p90 102 ms med)* | Fastest on both tiny and ~3k-token medium context with effectively **zero context-scaling penalty** (**1.5×–3.3× faster** than other decision models on medium context) and low price (**\$0.042/1M**) |
| **Fastest & most consistent on Baseten** | **Baseten** (`groundhog-1`, 26B-A4B MoE) | **93.4 ms** / **127.8 ms** *(CV 6.4% med)* | Tightest medium-context variance across all 11 models (**122.5–143.4 ms** min–max), beating even 2B `joey-1` on both tiny and medium thanks to sparse 4B-active MoE prefill (**14 ms / 39.5 ms** GPU container time) |
| **Lowest cost + tightest tiny-context jitter** | **Baseten** (`joey-1`, 2B) | **95.4 ms** / **135.8 ms** *(CV 3.7% tiny)* | Cheapest model tested (**\$0.010/1M**), ultra-tight tiny latency (**92.4–102.8 ms**), **17.5 ms / 32.0 ms** GPU container time |
| **Fastest 30B-class / long-context Baseten model** | **Baseten** (`bison-1`, Gemma 4 31B) | **114.0 ms** / **175.5 ms** | Faster than smaller 27B `mammoth-1` (**139.6 / 192.7 ms**) with **8.2× larger context window** (**135k** vs 16k) at the same **\$0.100/1M** price |
| **Cloudflare Workers AI (decision)** | **Cloudflare** (`clef-2`) | **228.7 ms** / **224.7 ms** | Flat context scaling (**-4.0 ms** from tiny to ~3k tokens), beating `clef-flash` (264.9 ms) and `gemini-decision-2` (284.2 ms) on medium context; pick `clef-flash` (**\$0.038/1M**) for **6.3× lower cost** |
| **Widest multimodal / 262k context** | **Gemini** (`gemini-decision-2`) | **190.4 ms** / **284.2 ms** | Faster than Cloudflare Clef on tiny context (**190.4 ms**, 17.8% CV) with native text/image/audio/video/PDF support up to 262k tokens (**\$0.100/1M**), though medium context showed higher tail jitter (p90 562 ms) |
| **Typed field extraction (Clairic)** | **Cloudflare** (`clairic-flash`, 9B) | **318.0 ms** / **470.2 ms** *(CV 18%)* | **1.9×–2.2× faster** and **2.4× cheaper** per input token than full 27B `clairic` (**603.2 / 1,046.5 ms**), with steady ~18% CV and no multi-second outliers |

---

## 1. Master Latency Leaderboard (12 Warm Uncached Trials per Model)

All 11 models ran **1 warmup probe + 2 context profiles × 6 interleaved uncached repeats = 12 measured trials/model** over persistent HTTP/1.1 keep-alive connections (`132/132` measured trials on reused TLS sockets; `0` HTTP errors; `0` rate-limit retries). Every trial carried a unique opening prefix (`[Ref <n>-<nonce>]`) to prevent prefix caching.

- **Decision models (9)** evaluated the **exact same 3-question schema** (`noul` yes/no + 4-option `choice` + 4-level `score`) over the same tiny (~55–80 state tokens; ~370–565 total input tokens) and medium (~2.5k–2.7k state tokens; ~2,950–3,150 total input tokens) inputs.
- **Extraction models (2)** (`clairic`, `clairic-flash`) ran over the **exact same tiny and medium state texts** with a matched 3-field typed schema (`text`, `date`, `number`).

### A. Decision Models (Sorted by Medium-Context Median Latency)

| Rank | Provider | Model | Arch / Context | Tiny p50 (ms) | Tiny p90 (ms) | Medium p50 (ms) | Medium p90 (ms) | Δ Tiny→Med | Overall p50 (ms) | Price (In / 1M) |
| :---: | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **1** | **Jev** | `jev-1.16` *(`jev-1.16.0`)* | Proprietary · 64k *(262k)* | **90.6** | 137.8 | **87.3** | **102.2** | **-3.3 ms** | **87.3** | \$0.042 |
| **2** | **Baseten** | `groundhog-1` | Gemma 4 26B-A4B · 16k | 93.4 | 109.4 | **127.8** | 139.9 | +34.4 ms | 120.5 | \$0.035 |
| **3** | **Baseten** | `joey-1` | Qwen3.5 2B · 16k | 95.4 | **99.8** | **135.8** | 209.0 | +40.4 ms | 104.1 | **\$0.010** |
| **4** | **Baseten** | `elephant-1` | Qwen3.5 9B · 16k | 103.5 | 164.2 | **147.2** | 183.9 | +43.7 ms | 140.4 | \$0.035 |
| **5** | **Baseten** | `bison-1` | Gemma 4 31B · 135k | 114.0 | 212.3 | **175.5** | 238.2 | +61.5 ms | 158.1 | \$0.100 |
| **6** | **Baseten** | `mammoth-1` | Qwen3.5 27B · 16k | 139.6 | 228.4 | **192.7** | 253.0 | +53.2 ms | 189.9 | \$0.100 |
| **7** | **Cloudflare** | `clef-2` | Qwen4 MoE · 64k | 228.7 | 284.6 | **224.7** | 320.9 | **-4.0 ms** | 224.7 | \$0.240 |
| **8** | **Cloudflare** | `clef-flash` | 9B · 64k | 225.4 | 355.0 | **264.9** | 437.2 | +39.6 ms | 262.5 | \$0.038 |
| **9** | **Gemini** | `gemini-decision-2` | Proprietary · 262k | 190.4 | 216.9 | **284.2** | 562.2 | +93.8 ms | 203.0 | \$0.100 |

### B. Extraction Models — Cloudflare Clairic (Same Tiny & Medium Texts, 3 Typed Fields)

| Rank | Provider | Model | Arch / Context | Passes | Tiny p50 (ms) | Tiny p90 (ms) | Medium p50 (ms) | Medium p90 (ms) | Δ Tiny→Med | Price (In / 1M) |
| :---: | :--- | :--- | :--- | :---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **1** | **Cloudflare** | `clairic-flash` | 9B Extraction · 64k | 13 | **318.0** | **426.7** | **470.2** | **597.2** | +152.2 ms | \$0.100 |
| **2** | **Cloudflare** | `clairic` *(`clairic-27b`)* | 27B Extraction · 64k | 13 | 603.2 | 728.0 | 1,046.5 | 4,345.5 | +443.3 ms | \$0.240 |

> **Visual Latency Scale — Decision Models, Tiny Context (p50 ms — shorter is better, 1 block ≈ 10 ms):**
> ```
> Jev        · jev-1.16           █████████                         90.6 ms
> Baseten    · groundhog-1        █████████                         93.4 ms  (srv 65.5 / ctr 14.0 ms)
> Baseten    · joey-1             ██████████                        95.4 ms  (srv 68.0 / ctr 17.5 ms)
> Baseten    · elephant-1         ██████████                       103.5 ms  (srv 69.5 / ctr 21.5 ms)
> Baseten    · bison-1            ███████████                      114.0 ms  (srv 81.5 / ctr 28.5 ms)
> Baseten    · mammoth-1          ██████████████                   139.6 ms  (srv 84.5 / ctr 23.0 ms)
> Gemini     · gemini-decision-2  ███████████████████              190.4 ms
> Cloudflare · clef-flash         ███████████████████████          225.4 ms
> Cloudflare · clef-2             ███████████████████████          228.7 ms
> ```
>
> **Visual Latency Scale — Decision Models, Medium Context (~3k in tok, p50 ms — shorter is better, 1 block ≈ 10 ms):**
> ```
> Jev        · jev-1.16           █████████                         87.3 ms
> Baseten    · groundhog-1        █████████████                    127.8 ms  (srv 93.0 / ctr 39.5 ms)
> Baseten    · joey-1             ██████████████                   135.8 ms  (srv 84.0 / ctr 32.0 ms)
> Baseten    · elephant-1         ███████████████                  147.2 ms  (srv 114.5 / ctr 65.0 ms)
> Baseten    · bison-1            ██████████████████               175.5 ms  (srv 134.0 / ctr 79.0 ms)
> Baseten    · mammoth-1          ███████████████████              192.7 ms  (srv 155.5 / ctr 96.5 ms)
> Cloudflare · clef-2             ██████████████████████           224.7 ms
> Cloudflare · clef-flash         ██████████████████████████       264.9 ms
> Gemini     · gemini-decision-2  ████████████████████████████     284.2 ms
> ```
>
> **Visual Latency Scale — Extraction Models (Clairic, 13 internal passes, 1 block ≈ 35 ms):**
> ```
> Cloudflare · clairic-flash (tiny)    █████████                   318.0 ms
> Cloudflare · clairic-flash (medium)  █████████████               470.2 ms
> Cloudflare · clairic       (tiny)    █████████████████           603.2 ms
> Cloudflare · clairic       (medium)  ██████████████████████████████ 1,046.5 ms
> ```

---

## 2. Detailed Profile Breakdown — Tiny vs. Medium Context

### A. Tiny Context (`n = 6` unique uncached cases per model)

| Provider · Model | Avg In Tok | Min (ms) | p50 (ms) | Mean ± SD (ms) | p90 (ms) | Max (ms) | CV | IQR (ms) |
| :--- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | ---: |
| **Jev · `jev-1.16`** | 564 | **43.4** | **90.6** | 93.1 ± 42.3 | 137.8 | 161.5 | 45.4% | 45.9 |
| **Baseten · `groundhog-1`** | 403 | 85.8 | 93.4 | 96.9 ± 11.7 | 109.4 | 118.4 | 12.1% | 9.3 |
| **Baseten · `joey-1`** | 402 | 92.4 | 95.4 | 96.3 ± 3.5 | **99.8** | **102.8** | **3.7%** | **1.9** |
| **Baseten · `elephant-1`** | 402 | 94.3 | 103.5 | 121.0 ± 46.3 | 164.2 | 214.4 | 38.3% | 14.5 |
| **Baseten · `bison-1`** | 403 | 109.0 | 114.0 | 145.3 ± 69.4 | 212.3 | 285.2 | 47.8% | 22.6 |
| **Baseten · `mammoth-1`** | 402 | 111.0 | 139.6 | 160.4 ± 55.2 | 228.4 | 246.0 | 34.4% | 73.3 |
| **Gemini · `gemini-decision-2`** | 372 | 145.3 | 190.4 | 184.4 ± 32.9 | 216.9 | 225.9 | 17.8% | 49.7 |
| **Cloudflare · `clef-flash`** | 514 | 142.6 | 225.4 | 243.1 ± 108.8 | 355.0 | 434.2 | 44.8% | 110.3 |
| **Cloudflare · `clef-2`** | 514 | 128.7 | 228.7 | 222.3 ± 62.5 | 284.6 | 289.9 | 28.1% | 86.6 |
| **Cloudflare · `clairic-flash`** *(ext)* | 590 | 290.3 | 318.0 | 346.3 ± 63.4 | 426.7 | 428.6 | 18.3% | 98.6 |
| **Cloudflare · `clairic`** *(ext)* | 575 | 514.9 | 603.2 | 618.9 ± 99.7 | 728.0 | 760.0 | 16.1% | 146.6 |

### B. Medium Context (`n = 6` unique uncached dossiers per model)

| Provider · Model | Avg In Tok | Min (ms) | p50 (ms) | Mean ± SD (ms) | p90 (ms) | Max (ms) | CV | IQR (ms) |
| :--- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | ---: |
| **Jev · `jev-1.16`** | 3,142 | **75.1** | **87.3** | **88.7 ± 11.7** | **102.2** | **103.0** | 13.2% | 19.2 |
| **Baseten · `groundhog-1`** | 3,073 | 122.5 | 127.8 | 130.1 ± 8.3 | 139.9 | 143.4 | **6.4%** | 11.3 |
| **Baseten · `joey-1`** | 2,957 | 105.3 | 135.8 | 152.6 ± 51.3 | 209.0 | 247.7 | 33.6% | 37.7 |
| **Baseten · `elephant-1`** | 2,957 | 139.6 | 147.2 | 157.1 ± 28.1 | 183.9 | 213.6 | 17.9% | **9.8** |
| **Baseten · `bison-1`** | 3,073 | 156.6 | 175.5 | 190.6 ± 50.2 | 238.2 | 290.4 | 26.3% | 22.1 |
| **Baseten · `mammoth-1`** | 2,957 | 175.7 | 192.7 | 209.2 ± 40.8 | 253.0 | 287.4 | 19.5% | 23.3 |
| **Cloudflare · `clef-2`** | 3,069 | 206.0 | 224.7 | 252.8 ± 58.1 | 320.9 | 358.1 | 23.0% | 49.1 |
| **Cloudflare · `clef-flash`** | 3,069 | 226.1 | 264.9 | 309.9 ± 129.9 | 437.2 | 568.3 | 41.9% | 60.2 |
| **Gemini · `gemini-decision-2`** | 3,022 | 163.6 | 284.2 | 342.0 ± 216.8 | 562.2 | 759.6 | 63.4% | 131.8 |
| **Cloudflare · `clairic-flash`** *(ext)* | 8,255 | 443.9 | 470.2 | 503.9 ± 90.7 | 597.2 | 681.0 | 18.0% | 57.9 |
| **Cloudflare · `clairic`** *(ext)* | 8,240 | 945.9 | 1,046.5 | 2,115.0 ± 2,674.1 | 4,345.5 | 7,571.8 | 126.4% | 137.1 |

---

## 3. Baseten Server & Container Latency Decomposition

Baseten returns per-request server timestamps (`x-baseten-sent-at - x-baseten-received-at` = **Server Total**) and GPU execution time (`x-baseten-container-duration-minimum-ms` = **Container**), letting us separate GPU compute from gateway routing and client RTT:

| Baseten Model | Arch | Tiny: Container / Server / E2E p50 | Medium: Container / Server / E2E p50 | Δ Container (Tiny→Med) | Server CV (Tiny / Med) |
| :--- | :--- | :---: | :---: | ---: | :---: |
| **`groundhog-1`** | Gemma 4 26B-A4B MoE | **14.0** / **65.5** / **93.4 ms** | 39.5 / 93.0 / **127.8 ms** | +25.5 ms | 3.5% / 4.3% |
| **`joey-1`** | Qwen3.5 2B | 17.5 / 68.0 / 95.4 ms | **32.0** / **84.0** / 135.8 ms | **+14.5 ms** | 3.3% / 4.6% |
| **`elephant-1`** | Qwen3.5 9B | 21.5 / 69.5 / 103.5 ms | 65.0 / 114.5 / 147.2 ms | +43.5 ms | 21.4% / **1.3%** |
| **`bison-1`** | Gemma 4 31B | 28.5 / 81.5 / 114.0 ms | 79.0 / 134.0 / 175.5 ms | +50.5 ms | 14.1% / 6.2% |
| **`mammoth-1`** | Qwen3.5 27B | 23.0 / 84.5 / 139.6 ms | 96.5 / 155.5 / 192.7 ms | +73.5 ms | 49.8% / 24.3% |

*Key takeaway:* Actual GPU prefill on Baseten takes only **14–29 ms** on tiny inputs and **32–97 ms** on ~3k-token inputs (`groundhog-1` ran at **14 ms** on every single tiny trial with `0.0%` container CV). The remaining **~50–55 ms** inside `srv_ms` is Baseten's control-plane/gateway overhead, plus **~28–40 ms** of client network RTT. That's also why `joey-1` (32 ms GPU) and `groundhog-1` (39.5 ms GPU) end up nearly tied end-to-end despite a 13× difference in total parameters.

---

## 4. Variance, Reliability & Gotchas

1. **Jev (`jev-1.16.0`) — Sub-100 ms standout with flat scaling:**
   - Fastest model in the suite across both tiny (**90.6 ms** p50, hitting **43.4 ms** min) and medium (**87.3 ms** p50, **75.1–103.0 ms** min–max, **13.2% CV**).
   - **API model-ID gotcha:** Sending `"model": "jev-1.16"` returns HTTP 400 (`Unknown model`), and `"model": "jev-latest"` currently routes to **`jev-1.14.0`**; you must specify **`jev-1.16.0`** explicitly to benchmark Jev 1.16.
   - `jev-1.16.0` reports `output_tokens: 81–83` in `usage` (for the structured JSON response), though TypeSafe only bills input tokens (\$0.042/1M).

2. **Baseten — Best scaling transparency & Gemma 4 superiority over Qwen 3.5:**
   - Within Baseten's own catalog, both Gemma 4 models outperformed their Qwen 3.5 size-class counterparts: **`groundhog-1`** (26B-A4B MoE) beat both `elephant-1` (9B) and `joey-1` (2B) at median latency, and **`bison-1`** (31B, 135k ctx) beat `mammoth-1` (27B, 16k ctx) by **25.6 ms** on tiny and **17.2 ms** on medium.
   - **Cold-start vs. warm behavior:** During initial pre-benchmark probing, a cold `elephant-1` replica took ~1.9 s once before settling into **~100–150 ms** warm. In our warm-connection benchmark (`reused=1`), all 5 Baseten models stayed under 291 ms max with zero 429s.
   - **Rate limits observed from live headers:** `joey-1` (500 RPM / 1M TPM), `elephant-1` (600 RPM / 2M TPM), `groundhog-1` & `bison-1` (120 RPM / 500k TPM), `mammoth-1` (200 RPM / **100k TPM** — tightest TPM bucket to watch under heavy concurrency).

3. **Cloudflare Workers AI (`clef-2`, `clef-flash`, `clairic`, `clairic-flash`):**
   - **`clef-2` vs. `clef-flash`:** `clef-2` delivered remarkably flat scaling (**228.7 ms** tiny → **224.7 ms** medium, 23% CV). Surprisingly, the smaller 9B `clef-flash` was no faster (**225.4 ms** tiny → **264.9 ms** medium) and noisier (42–45% CV, peaking at 568 ms), though it costs **6.3× less** (\$0.038 vs \$0.240/1M).
   - **Why Clairic is slower—and watch its billed token count:** Unlike single-pass decision models, `clairic` and `clairic-flash` ran **13 internal decoding passes** (`output_tok: 28–30`) to extract our 3 typed fields (`text`, `date`, `number`). More importantly, on the exact same medium dossier (~3,069 tokens on `clef-2`), Clairic reported **`~8,240–8,255` billed `input_tokens`** (~2.7× higher across 3 extracted fields). `clairic-flash` stayed fast and predictable (**318 / 470 ms**, 18% CV), whereas `clairic` (27B) clustered at **946–1,119 ms** on 5 of 6 medium runs but hit one **7,571.8 ms** tail spike on run 2.
   - **Schema note:** Clairic takes `fields` (not `questions`) and rejects `options` on `enum` fields (`enum` uses an `"enum": [...]` array; our benchmark used `text`, `date`, and `number`).
   - **Quota impact:** The entire 52-request Cloudflare run consumed only **~2,207 Neurons** (~22% of the 10,000/day Workers Free allocation), with zero 429s (default limit is 500 RPM for System One models).

4. **Google Gemini (`gemini-decision-2`):**
   - Clean, consistent tiny-context latency (**190.4 ms** p50, **145.3–225.9 ms**, **17.8% CV**), ahead of both Cloudflare Clef models.
   - Medium context (~3,022 input tokens) climbed to **284.2 ms** p50 with wide variance (**163.6–759.6 ms**, **63.4% CV**) driven by a single 759.6 ms outlier on run 12 (the other 5 runs ranged 163.6–364.7 ms).
   - **Connection keep-alive sensitivity:** Across all providers, cold TCP+TLS handshakes added ~80–160 ms on first-shot probes (`probe` rows with `reused=0`); using persistent keep-alive connections (`reused=1` on all 132 measured trials) eliminated artificial TLS penalties on slower-paced endpoints like Gemini.

---

## 5. Accumulated Spending (`log.txt` Row 1)

All **143 requests** (11 warmup probes + 132 measured trials; **143 / 143 HTTP 200**, zero retries) are logged append-only in [`log.txt`](./log.txt):

| Provider | Model | Task | Successful / Total Reqs | Total Input Tokens | Price (In / 1M) | Estimated Spend (USD) |
| :--- | :--- | :--- | ---: | ---: | :---: | ---: |
| **Jev** | `jev-1.16` (`jev-1.16.0`) | Decision | 13 / 13 | 22,769 | \$0.042 | \$0.000956 |
| **Baseten** | `joey-1` | Decision | 13 / 13 | 20,521 | \$0.010 | \$0.000206 |
| **Baseten** | `elephant-1` | Decision | 13 / 13 | 20,520 | \$0.035 | \$0.000719 |
| **Baseten** | `groundhog-1` | Decision | 13 / 13 | 21,224 | \$0.035 | \$0.000742 |
| **Baseten** | `mammoth-1` | Decision | 13 / 13 | 20,522 | \$0.100 | \$0.002051 |
| **Baseten** | `bison-1` | Decision | 13 / 13 | 21,224 | \$0.100 | \$0.002123 |
| **Gemini** | `gemini-decision-2` | Decision | 13 / 13 | 20,710 | \$0.100 | \$0.002073 |
| **Cloudflare** | `clef-2` | Decision | 13 / 13 | 21,978 | \$0.240 | \$0.005275 |
| **Cloudflare** | `clef-flash` | Decision | 13 / 13 | 21,974 | \$0.038 | \$0.000835 |
| **Cloudflare** | `clairic-flash` | Extraction | 13 / 13 | 53,571 | \$0.100 | \$0.005357 |
| **Cloudflare** | `clairic` | Extraction | 13 / 13 | 53,373 | \$0.240 | \$0.012808 |
| **Total** | **All 4 Providers / 11 Models** | — | **143 / 143** | **318,386** | — | **\$0.033145** |

*(Baseten costs use live `/v1/models` pricing; Gemini, Jev, and Cloudflare costs use published per-1M-input-token rates—output tokens are billed at \$0 across all 11 models. Cloudflare usage corresponds to ~2,207 Neurons total.)*
