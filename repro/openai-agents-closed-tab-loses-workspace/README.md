# OpenAI Agents Python: a closed browser tab deletes the sandbox workspace

An agent works in a sandbox workspace that the runner saves as a snapshot after every message. If the task that reads `result.stream_events()` is cancelled during that save, the save is cancelled too, the workspace is deleted, and nothing is logged. The Session keeps the whole turn, so the next message talks about files that are gone.

```
pip install openai-agents==0.30.0 uvicorn starlette httpx
python repro.py
python server.py guide
python server.py plain
```

No API key is needed: the model is scripted. The sandbox is `UnixLocalSandboxClient`, its files go to a temporary folder.

`repro.py` cancels the reader once, while the snapshot is being uploaded. Output with `openai-agents==0.30.0`, and the same on `main` at e3b476e:

```
first message
  shell: nine rows
  the answer is on the page
  saved: nothing
next message
  shell: cat: report.csv: No such file or directory
  the answer is on the page
```

`server.py` runs the agent behind real uvicorn and Starlette and drops the connection at different moments. The agent appends row1 to `report.csv`, runs a command that takes half a second, appends row2 and answers. `guide` is the loop from [Stop when your event consumer exits early](https://openai.github.io/openai-agents-python/streaming/#stop-when-your-event-consumer-exits-early), `plain` is a plain `async for`.

| Connection closed | Session | Snapshot, `guide` | Snapshot, `plain` |
|---|---|---|---|
| right after the first row | row1 | nothing | row1 |
| 200 ms later, during the slow command | row1 | nothing | row1 |
| right after the slow command | row1 | nothing | row1 |
| right after the second row | row1 row2 | nothing | row1 row2 |
| right after the answer | row1 row2 | nothing | row1 row2 |
| 20 ms after the answer | row1 row2 | nothing | nothing |
| 200 ms after the answer | row1 row2 | row1 row2 | row1 row2 |
| not closed | row1 row2 | row1 row2 | row1 row2 |

The moments around the answer depend on how fast the machine saves the snapshot (about 50 ms here).
