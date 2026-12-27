# lm-evaluation-harness: ruler_cwe is sent without RULER's solved example

    python repro.py [tokenizer]

Needs `lm_eval`, `wonderwords` and `transformers`. Counts the questions in each prompt: 2 means a solved example plus the real question.

lm_eval 0.4.13 and main 65a25f43, `Qwen/Qwen2.5-0.5B-Instruct` tokenizer, 4096 limit:

| Task | Questions per prompt | Prompt tokens |
|---|---|---|
| `ruler_cwe` | 1 | 2542-2734 |
| `ruler_vt` | 2 | 3848-3860 |

NVIDIA/RULER returns `few_shots + "\n" + input_text` for CWE (`scripts/data/synthetic/common_words_extraction.py`).
