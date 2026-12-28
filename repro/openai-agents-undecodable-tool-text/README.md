# OpenAI Agents SDK (Python): one undecodable file name in a tool result breaks the Session for good

On Linux `os.listdir()` returns a file name that isn't valid UTF-8 with a surrogate in it: `b"caf\xe9.pdf"` becomes `"caf\udce9.pdf"`. When a function tool returns such text, the next model request fails with `UnicodeEncodeError` before anything is sent. The tool result is already in the `Session`, so every later message fails the same way. Half an emoji, left by a service that cuts strings by UTF-16 length, does the same.

```
pip install openai-agents==0.30.0
python repro.py
```

No API key is needed, a local transport stands in for the API.
