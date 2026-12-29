# OpenAI Agents SDK: `reasoning_item_id_policy="omit"` is not applied to session history when a paused run resumes

A run resumed with `RunConfig(reasoning_item_id_policy="omit")` still sends `rs_...` ids from earlier session turns if it was paused for an approval before the app switched to that option. When the API no longer finds those ids, the run fails with a 404. A new message in the same session works.

```
uv run --python 3.13 --with openai-agents==0.30.0 repro.py
uv run --python 3.13 --with openai-agents==0.30.0 repro_404.py
```

Same result on openai-agents 0.30.0 and on `main` at 86d3b735. No API key needed.

`repro.py` prints the reasoning ids that reach the model. `None` is a stripped id, `rs_1` is from an earlier turn:

```
resumed run: ['rs_1', None]
new message: [None, None]
```

`repro_404.py` runs the same case against a local stand-in for the Responses API that has forgotten the old ids. The approved tool runs, then the model call gets a 404, and resuming once more gets it again:

```
approve, omit: 404 Item with id 'rs_1' not found. Deposits taken in this step: 1
resume once more, omit: 404 Item with id 'rs_1' not found. Deposits taken in this step: 0
new message, omit: Fine. Deposits taken in this step: 0
approve, call_model_input_filter: Fine. Deposits taken in this step: 1
```

The last line is the workaround: a `call_model_input_filter` that removes `id` from reasoning items.

The API now returns `encrypted_content` on reasoning items by default, and an item that has it can be sent back without the stored copy. Against the OpenAI API, `repro_404.py` therefore applies to session items that were saved without it.
