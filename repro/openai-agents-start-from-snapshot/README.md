# OpenAI Agents SDK: "Start from a snapshot" never restores the saved files

The sandbox guides say that a run with a fresh sandbox can start from saved workspace files: `snapshot=LocalSnapshotSpec(base_path=...)` in Python, `sandbox: { client, snapshot }` in JavaScript. Each script does two runs with the same options. The first one writes `notes.txt`, the second one reads it.

```
uv run --python 3.13 --with openai-agents==0.30.0 repro.py
npm install && node repro.mjs
```

Python, openai-agents 0.30.0 and `main` at 86d3b735. The second run starts without the file, because `create()` looks for a snapshot named after the new session:

```
'echo hello > notes.txt; ls' -> 'notes.txt'
'cat notes.txt' -> 'cat: notes.txt: No such file or directory'
saved archives: 2
```

JavaScript, `@openai/agents` 0.25.0 and `main` at 9624730a. The second run starts without the file, and then saves its empty workspace over the snapshot:

```
echo hello > notes.txt; ls -> notes.txt
  saved snapshot: 79 bytes, has notes.txt
cat notes.txt 2>&1 -> cat: notes.txt: No such file or directory
  saved snapshot: 41 bytes, does not have notes.txt
```

No API key is needed: the model is `ScriptedModel` from each SDK's testing module. macOS or Linux, because `UnixLocalSandboxClient` runs the commands on your machine.
