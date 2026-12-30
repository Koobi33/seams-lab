# Vercel AI SDK: resuming the stream after an approval loses the approved tool call

The user approves a tool call and reloads the page while the tool is running. `useChat({ resume: true })` resumes the stream, and the page ends with `No tool invocation found for tool call ID "call-1".` and an empty assistant message. The tool ran once, and the saved chat holds the whole answer. Works in `ai` 7.0.137, fails since 7.0.138.

```bash
npm install ai@7.1.23 @ai-sdk/react@4.0.219 react zod
node repro.mjs
node streamtext.mjs
```

No API key needed.

- `repro.mjs` gives the page the stream that `streamText` sends after an approval, with the default transport and with `resumeStreamIsReplay: false`.
- `streamtext.mjs` is the whole scene: a `streamText` route with `toolApproval`, a route that resumes the active stream, and a page that is reloaded.

Output:

```text
{} error No tool invocation found for tool call ID "call-1".
  parts: []
{ resumeStreamIsReplay: false } ready undefined
  parts: [ 'output-available', 'step-start', 'Updated.' ]
```

```text
loaded: tool-setPrice approval-responded
page:   (empty) | No tool invocation found for tool call ID "call-1".
saved:  tool-setPrice output-available, Updated.
```
