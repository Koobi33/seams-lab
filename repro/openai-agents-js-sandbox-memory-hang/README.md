# OpenAI Agents JS: `run()` can hang forever when overlapping runs with `memory()` share one sandbox session

```
npm install
node repro.mjs          # a second run starts while the first one is being turned into memory
node repro.mjs alone    # without the second run
node chat.mjs 1500      # one streamed chat, the user replies 1500 ms after seeing each answer
```

`repro.mjs` with `@openai/agents` 0.25.0 and `main` at fb46d9b3:

```
second: Noted.
first: still running after 10 s
third: Noted.
transcripts: 3, turned into memory: 0
```

`repro.mjs alone`:

```
first: Noted.
third: Noted.
transcripts: 2, turned into memory: 2
```

The first run hangs when its phase 1 run ends while the second run is saving its transcript. `repro.mjs` makes that moment certain: phase 1 answers 10 ms after the model has answered the second message.

`chat.mjs` leaves it to the user's reply time. It is a chat of three messages, a new agent object for each, and phase 1 takes the model one second. With 0.25.0 on a MacBook:

| Reply after | Chats with a request that never finished |
| --- | --- |
| 0.1 to 1.2 s | 0 of 12, 0 of 12 |
| 1.3 to 2.8 s | 14 of 16, 16 of 16 |

(two rounds, one chat for every 0.1 s)

Ways out: one run at a time per sandbox session, or `memory({ generate: false })`.

No API key needed, the model is `ScriptedModel`. Tested on macOS.
