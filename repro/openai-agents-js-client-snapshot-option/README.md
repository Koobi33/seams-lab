# OpenAI Agents JS: snapshot settings of the sandbox client are ignored when the runner creates the session

An app sets its own snapshot store on `UnixLocalSandboxClient`, so that any server can continue a paused run. The runner gets that client as `sandbox: { client }` and saves the workspace in the home folder of the first server instead. The second server can't continue.

```
npm install
node repro.mjs
```

No API key is needed: the model is scripted. The files of both servers go to a temporary folder: the script sets `OPENAI_AGENTS_SANDBOX_SNAPSHOT_DIR`, without it the copy goes to your home folder.

Output with `@openai/agents@0.25.0`, and the same on `main` at dc4d893:

```
snapshots in the store: 0
snapshots in the home folder of server 1: 1
server 2: UserError: UnixLocal sandbox workspace is unavailable and no local snapshot could be restored.
```

With the store passed to the run as well, `sandbox: { client, snapshot: { type: 'remote', store } }` (on 0.25.0 the client needs it too):

```
snapshots in the store: 1
snapshots in the home folder of server 1: 0
server 2: Done.
```
