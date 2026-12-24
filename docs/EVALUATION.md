# Evaluation report

## What was actually measured in the v0.3 rebuild (2026-12-24)

Only the bundled **synthetic** fixture pairs were run. They validate the
scoring harness; they are **not** a transcription-accuracy claim for any
model, because no provider key or consented lecture recording was available
in the build environment.

```bash
python3 benchmarks/evaluate.py benchmarks/fixtures/synthetic-pairs.json
```

| Clip | Language | WER | CER | Timestamp median | Timestamp p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| synthetic-en | en | 0.000 | 0.000 | 0.2 s | 0.4 s |
| synthetic-fr | fr | 0.167 | 0.243 | 0.5 s | 0.7 s |
| Macro average | — | 0.083 | 0.122 | — | — |

Representative failure in the fixture: the French hypothesis drops
"pondérée" ("weighted"), changing the technical meaning while looking
fluent. That is exactly why generated notes must cite transcript segments
and why vocabulary lists exist for technical terms.

Normalization: casefold; punctuation removed except apostrophes;
whitespace words. Aggregate by language and noise condition before
comparing systems. This harness does not score summary quality.

## Evidence support in generated notes

Structural checks are automated and tested: every "lecture" section must
cite existing segment IDs or the provider response is rejected; sections
without evidence are labelled "Insufficient transcript evidence" in the UI
and Markdown export; supplementary explanations are labelled separately.
Citation *correctness* (does the segment actually support the claim?) still
needs human review on real lectures — see the protocol in TESTING.md.

## Required before any accuracy claim

1. Record the original scripts in `benchmarks/references/` (clean, distant,
   noisy; English, French, mixed) with consent, or use licensed corpora.
2. Transcribe identical audio with each candidate model; keep raw output,
   model ID, date, processing time and cost.
3. Report WER/CER, term accuracy, timestamp p95, latency and failures
   (silence hallucination, speaker confusion, number errors) per condition.
4. Blind-score note claims against cited segments with a human checklist.

Until then: processing time, cost and accuracy are **unmeasured**, and the
product must not promise them.
