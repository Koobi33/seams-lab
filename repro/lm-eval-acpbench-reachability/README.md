# lm-eval: ACPBench reachability scores for answers outside the stored examples

    pip install 'lm_eval[acpbench]'
    python repro.py

On Apple Silicon run `pip install --no-deps kstar-planner==1.6.0` afterwards: the pinned 1.4.2 wheel contains an x86 binary.

No model needed, takes a few minutes. Output on lm_eval 0.4.13 and main 65a25f43:

    example: (sail l1 l1) scores 1.0, (sail l4 l4) scores 0.0
    acp_areach_gen: 110 questions have other correct actions; tried 110, credited 0
    acp_reach_gen: invented objects credited 74 of 74
