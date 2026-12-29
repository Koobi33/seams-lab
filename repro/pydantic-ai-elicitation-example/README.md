# Pydantic AI: the elicitation example in the docs accepts URL requests without showing the URL

A shop asks the user to open a payment page (MCP URL elicitation). The handler from `docs/mcp/client.md` prints the message without the URL, and the shop gets `accept` even though the user types "no".

```
pip install "pydantic-ai-slim[mcp]==2.85.0"
python repro.py
```

No API key is needed: the model is `TestModel`, and the script types "no" itself.

```
Pay for the kettle
Response: no
{"buy_kettle":"the shop got: {'action': 'accept', 'content': {'response': 'no'}}"}
```
