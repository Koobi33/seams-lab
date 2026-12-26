# deepeval: MIPROv2 scores goldens with their own answers in the prompt

    pip install deepeval optuna
    python repro.py

The app knows nothing and can only copy an answer from the examples in its prompt. No API key needed. deepeval 4.3.7:

    20 goldens: original prompt 0.00, reported for the best prompt 0.20 (4 examples in it), best prompt on unseen goldens 0.00
    50 goldens: original prompt 0.00, reported for the best prompt 0.08 (4 examples in it), best prompt on unseen goldens 0.00
