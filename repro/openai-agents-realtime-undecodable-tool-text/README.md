# OpenAI Agents SDK (Python): a voice agent goes silent when a tool returns half an emoji

A service that cuts strings by UTF-16 length can leave half an emoji at the end of a preview: `"See you at 8 \ud83d"`. When a `RealtimeAgent` tool returns such text, the tool output never leaves the client. The tool has already run, the model is not told, and the agent says nothing. The app sees only an `error` event about delivery. A file name that isn't valid UTF-8 (`os.listdir()` on Linux) does the same.

```
pip install openai-agents==0.30.0
python repro.py
```

No API key is needed, a local WebSocket server stands in for the API.
