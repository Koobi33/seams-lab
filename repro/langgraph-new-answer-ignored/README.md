# LangGraph: a new answer to a pending interrupt is ignored if the node raised after reading the first one

A node asks "Pay the deposit of 40.00?", gets a yes, and the bank call raises. The interrupt is still pending. The next answer is a no, but `interrupt()` returns the earlier yes and the deposit is paid.

```
uv run --python 3.13 --with langgraph==1.3.6 repro.py
uv run --python 3.13 --with langgraph==1.3.6 mistyped.py
uv run --python 3.13 --with langgraph==1.3.6 two_questions.py
uv run --python 3.13 --with langgraph==1.3.6 stopped.py
uv run --python 3.13 --with langgraph==1.3.6 retry.py
uv run --python 3.13 --with langchain==1.7.1 tool.py
uv run --python 3.13 --with langchain==1.7.1 per_call.py
npm install @langchain/langgraph@1.8.2 @langchain/core@1.5.7 && node repro.mjs
```

`repro.py`:

```
the node gets True
TimeoutError: the bank does not answer
still open: ['Pay the deposit of 40.00?']
the node gets True
{'paid': True}
```

`mistyped.py`: the answer itself makes the node fail, so no later answer can correct it. The last line is the way out: `graph.invoke(None, graph.get_state(config).config)` replays the checkpoint and the node asks again. In LangGraph.js use `await graph.updateState(config, null)` and `await graph.invoke(null, config)`, because a replay there gives the node the old answer. The interrupt id is different on each run.

```
ana@exmaple.com -> the mail server refuses ana@exmaple.com
ana@example.com -> the mail server refuses ana@exmaple.com
ana@example.com -> the mail server refuses ana@exmaple.com
{'7d54b074f89ae18fed9f10fe68fcfec1': 'ana@example.com'} -> the mail server refuses ana@exmaple.com
ana@example.com -> {'sent_to': 'ana@example.com'}
```

`two_questions.py`: the second answer to "Cancel the booking?" is taken as the answer to "Give up the deposit?", which nobody has been asked yet. Once by value, once by interrupt id.

```
{'cancelled': 'yes', 'refunded': 'no'}
{'cancelled': 'yes', 'refunded': 'no'}
```

`tool.py`: the same in `create_agent`, with a tool that calls `interrupt()`. `per_call.py`: the same with `HumanInTheLoopMiddleware(interrupt_mode="per_call")`, a reject runs the tool. `repro.mjs`: the same in LangGraph.js.

`stopped.py`: how the node stopped matters. After a node `timeout` or a cancelled `ainvoke()` the new answer is used. After a cancelled `astream(stream_mode="messages")` the node gets the old one.

```
node timeout
  the node gets True
  NodeTimeoutError
  the node gets False
  {'paid': False}
cancelled ainvoke()
  the node gets True
  TimeoutError
  the node gets False
  {'paid': False}
cancelled astream(stream_mode="messages")
  the node gets True
  TimeoutError
  the node gets True
  {'paid': True}
```

`retry.py`: what works today and should keep working. The documented retry after an error, `invoke(None, config)`, goes on with the answer that the node already got.

```
resume by value, durability=async
  the node gets True
  the node gets True
  done: {'paid': True}
resume by id, durability=async
  the node gets True
  the node gets True
  done: {'paid': True}
resume by value, durability=exit
  the node gets True
  the node gets True
  done: {'paid': True}
resume by id, durability=exit
  the node gets True
  the node gets True
  done: {'paid': True}
```

Same result on langgraph 1.3.6 and on `main` at 5069018. No API key needed.
