# `useStream` runs a server tool twice when a headless tool in the same response finishes first

The model calls two tools in one response: `memory_put`, a [headless tool](https://docs.langchain.com/oss/javascript/langchain/frontend/headless-tools) that the page runs, and `charge_deposit`, which takes a second on the server. The page finishes first and `useStream` resumes the run with `multitaskStrategy: "interrupt"`. The server cuts the first run and starts `charge_deposit` again. Both charges go through.

```bash
npm install
node repro.mjs
```

With `@langchain/react` 2.0.0 and 2.1.1:

```
runs: interrupted (enqueue), success (interrupt)
tool results in the chat: memory_put, charge_deposit
deposit charged: 2 times
```

With 1.3.1:

```
runs: success (enqueue), success (enqueue)
tool results in the chat: memory_put, charge_deposit
deposit charged: 1 times
```

`repro.mjs` starts the JS Agent Server (`langgraphjs dev`) on port 2024 and opens the page in jsdom. The server and the hook are the real packages, the model is `fakeModel()` from `langchain`, so no key is needed.

## Two headless tools, Python Agent Server

The same line loses a result when the model calls two headless tools in one response. The Python server sends each interrupt in its own event, so the page sends two resumes, and the second cancels the first.

```bash
pip install "langgraph-cli[inmem]==0.5.2" langgraph-api==0.20.7 langchain==1.7.1
node two_tools.mjs
```

```
chat 1: tool results 2 of 2, calls still open 0, page: idle, error none, last message "Done."
chat 2: tool results 1 of 2, calls still open 1, page: idle, error none, last message "{"call_a689f1e2": {"success": true, "key": "name"}}"
...
4 of 5 chats lost a result
```

How many chats lose one depends on timing: 2 to 4 of 5 in my runs.
