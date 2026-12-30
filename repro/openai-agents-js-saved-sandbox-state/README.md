# OpenAI Agents JS: one failed run makes the saved sandbox state unusable

An app saves the sandbox state of a chat and later passes it to the runner as `sandbox: { client, sessionState }`. If that run fails on a model error, the SDK has already deleted the snapshot that the saved state names, and no later run can start from it.

```
npm install
node repro.mjs
```

No API key is needed: the model is scripted. The sandbox is `UnixLocalSandboxClient`, its files go to a temporary folder.

`node approval.mjs` shows the same loss with a `RunState` that was saved as text while a tool waited for approval.

Output with `@openai/agents@0.25.0`, and the same on `main` at 5f1babc:

```
attempt 1: Error: 503 The model is overloaded
           snapshot of the saved state exists: false
attempt 2: UserError: UnixLocal sandbox workspace is unavailable and no local snapshot could be restored.
           snapshot of the saved state exists: false
attempt 3: UserError: UnixLocal sandbox workspace is unavailable and no local snapshot could be restored.
           snapshot of the saved state exists: false
```
