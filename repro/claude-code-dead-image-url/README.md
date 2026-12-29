# Claude Code: an image URL that can no longer be downloaded makes every later message fail

An Agent SDK app sends a picture as an image block with a `url` source. Claude Code sends the link again with every request of the session. Once the link has expired, the API refuses each of them, also for messages without a picture and for `/compact`.

```
uv run --python 3.13 --with claude-agent-sdk==0.2.205 repro.py
```

```
Image URL
  attachment: Yes.  (last request with the link)
  text: API Error: 400 Unable to download the file. Please verify the URL and try again.  (last request with the link)
  /compact: Error during compaction: API Error: 400 Unable to download the file. Please verify the URL and try again.  (last request with the link)
  text: API Error: 400 Unable to download the file. Please verify the URL and try again.  (last request with the link)
```

A PDF with a `url` source behaves the same. In the control only the text of the refusal is different (`Could not process image`), and Claude Code removes the picture and goes on:

```
Control: another refusal text
  attachment: Yes.  (last request with the link)
  text: API Error: an image in the conversation could not be processed and was removed. Re-read the file with a different approach if you still need it.  (last request with the link)
  /compact:   (last request without the link)
  text: Yes.  (last request without the link)
```

Claude Code 2.1.358. No API key needed: a stub on localhost stands in for the Messages API. The refusal text is the one the live API returns.

Workaround: send pictures as base64. A session that is already stuck answers again if `SessionStore.load()` replaces the image block.
