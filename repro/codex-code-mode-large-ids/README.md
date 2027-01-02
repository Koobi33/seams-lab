# Codex: a tool called from `exec` gets a different 64-bit id

The user asks Codex to delete a post. One `exec` script finds the post and deletes it by the id from the result.
The MCP server gets another id. A local server plays the model, so no API key is needed.

```
npm install -g @openai/codex@0.180.0
pip install mcp==2.4.1
python repro.py            # gpt-6.2-sol calls tools from `exec`
python repro.py gpt-5.5    # gpt-5.5 calls tools directly
```

Output with `gpt-6.2-sol`:

```
find_posts {"query": "party"} -> {"posts":[{"id":1874592013847265281,"text":"Party at my place on Friday"}]}
delete_post {"id": 1874592013847265300} -> There is no post 1874592013847265300.
```

Output with `gpt-5.5`:

```
find_posts {"query": "party"} -> {"posts":[{"id":1874592013847265281,"text":"Party at my place on Friday"}]}
delete_post {"id": 1874592013847265281} -> Post 1874592013847265281 is deleted.
```

Same result with 0.181.0-alpha.34 (macOS, Python 3.13).
