# OpenAI Agents (Python): an approval resumed with a new `AdvancedSQLiteSession` leaves the branch

A guest edits a message, the app creates a branch, and the next answer pauses for approval. The approval comes in another web request, which opens the session again with the same session ID and database file. The tool result is saved on `main`, its call stays on the branch.

```bash
uv run --with openai-agents==0.30.0 repro.py          # as in the sessions guide
uv run --with openai-agents==0.30.0 repro.py switch   # calls switch_to_branch() after opening the session: both stay on the branch
```

No API key needed, the model is scripted.
