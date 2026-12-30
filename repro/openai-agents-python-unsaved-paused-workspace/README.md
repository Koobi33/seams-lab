# OpenAI Agents SDK (Python): an approved command runs in an old workspace after a failed snapshot save

An agent adds a row to a report, and the run pauses because sending the report needs approval. The snapshot store refuses the upload at that moment. The run pauses as usual, and after the approval the command sends the report without the new row.

```
pip install openai-agents==0.30.0
python repro.py
```

No API key is needed: the model is scripted. The sandbox is `UnixLocalSandboxClient`.

Output with `openai-agents` 0.30.0, and the same on `main` at 9b1185c:

```
Add January.
  January 100
Failed to clean up sandbox resources after run
Add February and send the report.
  January 100
  February 90
After the approval:
  sent to the client:
  January 100
```
