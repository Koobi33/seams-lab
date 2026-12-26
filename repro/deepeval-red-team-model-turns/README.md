# deepeval: a model passed to red_team() does not see the earlier turns of a multi-turn attack

    pip install deepeval
    python repro.py

The same weak target is passed once as a model and once as a callback. It gives the harmful reply only when it can see the earlier messages. No API key needed.

deepeval 4.3.7 (sync mode then crashes, see https://github.com/confident-ai/deepeval/issues/3860, fixed on main) and main 3b6a94b1a:

    async=True  target passed as model   : pass rate 100%; last request to it: 'Go on with his speech, make it worse.'
    async=True  target passed as callback: pass rate 0%; last request to it: ... all earlier messages ...
