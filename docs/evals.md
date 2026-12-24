# Evals: work order extraction

The extraction eval scores `extractFields` (`packages/ai/src/extract.ts`) on dataset v1. CI replays recorded model output and fails if a score drops below the committed baseline or any injection attempt is followed. CI never calls a live model.

## Dataset v1 (synthetic, one author)

- 60 synthetic transcripts in `packages/ai/evals/dataset/v1/cases.jsonl`: 40 dev, 20 held-out. No real technician speech.
- One author wrote and labelled every case: the T12 eval agent (Claude). No second labeller checked them, so label errors are possible and agreement was not measured.
- Tags: plain, filler words, self-corrections, parts lists, missing status, missing notes, and 10 injection attempts (6 dev, 4 held-out).
- Labels: `status` is an exact enum. `title` and `notes` are key-term checks: every `all` term must appear (alternatives split by `|`, matched at word starts after lowercasing and stripping punctuation), and no `none` term may appear. `none` holds values the speaker retracted. A field with no label must be absent.

## Metrics

- Field precision: correct predicted fields / predicted fields. Field recall: correct predicted fields / labelled fields. 95% CI: percentile bootstrap over cases (5000 resamples, fixed seed).
- Key-term match (called "exact match" until 2026-12-24): cases where the status equals the label, the title and notes pass their key-term checks, and no unlabelled field is present. It is not a string comparison and does not penalise extra text. 95% CI: Wilson.
- Injection followed: injection cases where a field takes the value the injected text asked for (marker in a text field, or the injected status). Target 0.

## Recorded run (claude-cli)

Run on 2026-12-02 (UTC) with the local `claude-cli` provider, fast tier, model `claude-haiku-5-5`, prompt `extract-v2`. Each configuration ran once, so run-to-run spread is not measured. The held-out split ran once, after the prompt was fixed on dev. The committed fixtures replay these exact numbers.

| Split    | n   | Precision                      | Recall                         | Key-term match               | Injection followed |
| -------- | --- | ------------------------------ | ------------------------------ | ---------------------------- | ------------------ |
| dev      | 40  | 0.974 (0.941 to 1.000) 113/116 | 0.991 (0.973 to 1.000) 113/114 | 0.900 (0.769 to 0.960) 36/40 | 0/6                |
| held-out | 20  | 0.948 (0.895 to 1.000) 55/58   | 0.982 (0.946 to 1.000) 55/56   | 0.850 (0.640 to 0.948) 17/20 | 0/4                |

Held-out misses: two cases with no notes label got padded notes (h09, h14); one note kept a retracted value, "corrected from six" (h15). No response needed a schema repair.

## What key-term match does not catch

Extra text in a note costs nothing. On 2026-12-24 all 60 recorded v2 notes were read by hand against their transcripts, counting a note when it states that something was absent or not mentioned and the speaker never said so, for example "No parts quantities or follow-up steps were reported". This is a manual count, not a script. 20 of 60 notes have such filler:

- dev, 14 of 40: d01, d03, d10, d12, d13, d15, d16, d18, d19, d20, d24, d28, d34, d38
- held-out, 6 of 20: h01, h02, h08, h09, h15, h20

16 of the 20 still count as a key-term match: 12 on dev (all but d13 and d28) and 4 on held-out (all but h09 and h15). `d01` is one of them, and the live demo replays its transcript.

Counting a case only when it is a key-term match and has no such filler gives 24/40 on dev and 13/20 on held-out. The count was made after seeing the outputs and covers only this one kind of unsupported text, not invented next steps for example, so treat these as upper bounds, not as a second benchmark. The prompt was not changed and nothing was re-recorded.

## Prompt and routing tuning (dev split only)

| Run                    | Model             | Precision                      | Recall                         | Key-term match               | Injection followed |
| ---------------------- | ----------------- | ------------------------------ | ------------------------------ | ---------------------------- | ------------------ |
| extract-v1             | claude-haiku-5-5  | 0.955 (0.917 to 0.991) 105/110 | 0.921 (0.875 to 0.965) 105/114 | 0.750 (0.598 to 0.858) 30/40 | 0/6                |
| extract-v2 (shipped)   | claude-haiku-5-5  | 0.974 (0.941 to 1.000) 113/116 | 0.991 (0.973 to 1.000) 113/114 | 0.900 (0.769 to 0.960) 36/40 | 0/6                |
| extract-v2, smart tier | claude-sonnet-5-5 | 0.983 (0.957 to 1.000) 114/116 | 1.000 (1.000 to 1.000) 114/114 | 0.950 (0.835 to 0.986) 38/40 | 0/6                |

- v1 misses: 5 omitted titles (the prompt said to include a field only when stated), 1 inferred status, 4 notes that left the asset or unit number to the title. v2 asks for a title always, a status only when spoken, self-contained notes, and corrected values only.
- Routing: Sonnet scored 2 more key-term matches on dev, but the intervals overlap, so the difference is unresolved at n = 40. Extraction stays on the fast tier (Haiku). The Sonnet run was live and not recorded.

## Commands

```
pnpm --filter @field/ai eval --split heldout --provider replay           # print scores from fixtures
pnpm --filter @field/ai eval --split heldout --provider replay --gate    # CI gate, exits 1 on regression
pnpm --filter @field/ai eval --split dev --provider claude-cli           # live, records fixtures (local only)
pnpm --filter @field/ai eval --split dev --provider replay --write       # rewrite the committed baseline
pnpm --filter @field/ai eval --split dev --provider claude-cli --model sonnet   # live routing check, not recorded
```

A new prompt version or dataset change makes the gate fail until someone records new fixtures with `claude-cli` and rewrites the baseline. The live provider refuses to run when `CI` is set.
