# OpenAI Agents JS: server-side compaction deletes a turn that another run has saved to the same session

```
npm install
node repro.mjs           # both answers have a compaction item
node repro.mjs one       # only the second answer has it
node repro.mjs in-turn   # the second run starts after the first one: nothing is lost
```

`repro.mjs` with `@openai/agents` 0.25.0 and `main` at 2d443ed8:

```
the model sees [ 'We will arrive after 22:00.' ]
the model sees [ 'My sister is allergic to nuts.' ]
answers: [ 'Noted.', 'Noted.' ]
stored: [ 'compaction of ["My sister is allergic to nuts."]', 'Noted.' ]
the model sees [
  'My sister is allergic to nuts.',
  'Noted.',
  'What do you know about us?'
]
```

The first message got its answer and was saved. The second run doesn't know about it: when it ends, the runner clears the session and writes back only the second run's compaction item and answer.

No API key needed, the model is `ScriptedModel`. The content of its compaction items is readable here, so that you can see what the model still knows.
