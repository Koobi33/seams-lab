# LangGraph: a crash runs finished nodes of a wide super-step again

100 parallel nodes each record a payment. The process is killed after 50 of them have finished, then the run is resumed from the checkpointer. The writes of a finished node wait in the same queue as nodes that have not started yet, so none of the 50 results is saved and all 50 payments are made again.

```sh
uv run --python 3.13 --with langgraph==1.3.6 --with langgraph-checkpoint-sqlite==3.2.0 repro.py
```

Results on a 10-core machine, the same on langgraph 1.3.6 and `main` at 5069018:

| | finished before the crash | ran again after resume |
|---|---|---|
| `invoke` | 50 | 50 |
| `invoke`, `max_concurrency=100` | 50 | 0 |
| `ainvoke`, `max_concurrency=5` | 50 | 50 |
| `ainvoke` | 50 | 0 |

`durability="sync"` is set in every case. By default `invoke` runs nodes in a thread pool of CPU count + 4 threads (at most 32), so the first row depends on the machine: with 2 CPUs a super-step of 7 nodes is enough.
