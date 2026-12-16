# Two numbers decide how long a model may take, and the smaller one wins

Written 16 Dec 2026, after a turn took 29.8 seconds to answer a plain question.

## The two numbers

| Where | Column | Value at the time of writing |
| --- | --- | --- |
| `ai_models` | `response_timeout_ms` | per model: deepseek-v4-flash 30000, gemini-3.8-flash 45000, gpt-oss-20b 20000 |
| `ai_router_settings` | `free_race_timeout_ms` | 20000 |

The router reads the settings value, clamps it (`index.ts:2496`:

```ts
freeRaceTimeoutMs: Math.max(1000, Math.min(30000, Number(settingsRow?.free_race_timeout_ms) || 5000)),
```

) and hands it to the race that starts the candidates (`firstReady(..., settings.freeRaceTimeoutMs, ...)`,
`index.ts:3524`). The model's own `response_timeout_ms` is never the number that ends the call.

**So the effective cap is `min(model, free_race)`, which today is 20 seconds for every model**, whatever
its own column says. A model that needs longer is not slow, it is impossible: it is aborted at 20s and
the next candidate answers.

## What that looked like

`gemini-3.8-flash` is configured for 45 seconds. On 16 Dec at 18:08:47Z an attempt row recorded
`attempt_status=timeout`, `error_code=model_timeout`, `duration_ms=20005`, `error_reason="The signal has
been aborted"`. There is no provider body to quote, because the abort came from this side. The turn that
contained it was 29.8 seconds on the door: 20 seconds of a model that could not finish inside the cap,
then a 2.6-second answer from the model behind it.

## The rule

Do not raise `free_race_timeout_ms` to accommodate a slow model. A slower first answer is worse than a
different answer. Either the model finishes inside the cap or it leaves the list.

## The defect this shares with `enabled`

`ai_models.enabled` and `suly_model_order.enabled` are two words for two different questions, and
`ai_models.enabled` decides: the router reads the catalog with `.eq("enabled", true)` (`index.ts:2438`)
and drops an order row whose model is missing from it (`if (!model) continue;`, `index.ts:2527`). Two
numbers for one question, decided in two places, is the same shape as two `enabled` columns for one
question. When one of them is made single, the other should be too.
