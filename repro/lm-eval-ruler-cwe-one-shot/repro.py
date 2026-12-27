"""Counts how many questions a RULER prompt holds: 2 = solved example + real one.

python repro.py [tokenizer]
"""
import contextlib
import io
import random
import sys
from importlib.metadata import version

from transformers import AutoTokenizer

from lm_eval.tasks.ruler import cwe_utils, vt_utils

tok = AutoTokenizer.from_pretrained(sys.argv[1] if len(sys.argv) > 1 else "Qwen/Qwen2.5-0.5B-Instruct")
random.seed(0)
with contextlib.redirect_stdout(io.StringIO()):
    cwe = cwe_utils.sys_word_pair_random(20, 4096, tokenizer=tok)
    example = vt_utils.sys_vartrack_w_noise_random(tok, 1, 500, incremental=5)[0]
    vt = vt_utils.sys_vartrack_w_noise_random(tok, 20, 4096, icl_example=example)
print("lm_eval", version("lm_eval"))
for name, rows, question in (
    ("ruler_cwe", cwe, "What are the 10 most common words"),
    ("ruler_vt", vt, "Find all variables that are assigned"),
):
    questions = {row["input"].count(question) for row in rows}
    tokens = [len(tok(row["input"] + row["gen_prefix"]).input_ids) for row in rows]
    print(f"{name}: questions per prompt {questions}, prompt tokens {min(tokens)}-{max(tokens)} for a 4096 limit")
