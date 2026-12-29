# Pydantic AI: a conversation older than 30 days fails on every message with `openai_previous_response_id='auto'`

OpenAI keeps stored responses for 30 days by default. With `'auto'`, Pydantic AI keeps sending the id of the last response after OpenAI has deleted it, so every message gets a 400, although the app passes the full history.

```
uv run --python 3.13 --with "pydantic-ai-slim[openai]==2.85.0" repro.py
uv run --python 3.13 --with "pydantic-ai-slim[openai]==2.85.0" --with websockets repro_websocket.py
uv run --python 3.13 --with "pydantic-ai-slim[openai]==2.85.0" repro_image.py
```

```
day 0
    sent: previous_response_id=None, 1 input item(s)
    Hi, Maria!
day 0, second message
    sent: previous_response_id=resp_1, 1 input item(s)
    Hi, Maria!
day 31
    sent: previous_response_id=resp_1, 1 input item(s)
    400 previous_response_not_found
day 31, once more
    sent: previous_response_id=resp_1, 1 input item(s)
    400 previous_response_not_found
```

`repro_websocket.py` does the same with `openai_transport='websocket'`, which turns `'auto'` on by itself.

`repro_image.py` uses default settings and an image from `ImageGenerationTool`. The image is replayed as a bare id, so every message after the 30 days gets a 404:

```
day 31
    sent: image ids ['ig_1']
    404 Item with id 'ig_1' not found.
```

No API key needed. A local stand-in answers like the Responses API, and clearing its storage plays the 30 days. Same result on 2.85.0 and on `main` at c407c2855.

The 30 days come from OpenAI's docs and weren't tested on the live API.

Until it is fixed: for old conversations, set `openai_send_reasoning_ids=False` and leave `openai_previous_response_id` out (with the WebSocket transport, pass `None`). The request then carries the whole history without references to stored items. The model no longer sees that it generated the image.
