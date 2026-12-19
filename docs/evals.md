# Evals

```sh
make eval-rx             # Rx extraction, mock, checks the gates
make eval-messages       # dentist message guardrails, mock, checks the gates
make eval-rx-live        # needs credentials
make eval-messages-live  # needs credentials
```

`make test` runs both mock evals as part of the engine tests.

| Eval | Metric | Mock (committed) | Live (committed) |
|---|---|---|---|
| Rx extraction, live model claude-haiku-5-5 (n=30) | wrong but high confidence | 0 | 0 |
| | conflict recall | 1.0 | 1.0 |
| | material accuracy | 0.80 | 1.0 |
| | tooth number (FDI) accuracy | 0.90 | 1.0 |
| | unresolved rate | 0.4667 | 0.2667 |
| | mean latency | – | 1.3 s |
| Dentist messages, live model claude-sonnet-5-5 (n=10) | guardrail pass | 10/10 | 10/10 |
| | fallbacks to the template | 0 | 0 |

"Guardrail pass" counts the drafts the drafter wrote that passed the same checks the service applies before any message is sent: no blaming or forbidden wording, rescan and proceed options with no option repeated, every measured value quoted, no millimetre value other than a measured value or a threshold, and a proceed option that says the clearance guarantee does not apply. A draft replaced by the template fallback does not count as a pass.

Mock results are in `services/engine/engine/evals/results/`. The mock extractor only handles clear cases, so its accuracy is lower and it leaves many cases unresolved. The live runs write `rx-live.json` and `messages-live.json` next to them.

The first live Rx run scored 0.9333 on material: the model did not know that Katana and Lava Plus are zirconia brands, so it held those cases for a technician. A rerun of a conflict case also showed the model sometimes returned no unit when the notes had no tooth number, which let the form's material through unchallenged. The fix gives the prompt the material glossary from `engine/rx/vocab.py`, with more brand names, and asks for one unit even without a tooth number. Live runs vary a little between runs; the gates (no wrong-but-confident result, full conflict recall, material accuracy of at least 0.95) held on two consecutive runs.
