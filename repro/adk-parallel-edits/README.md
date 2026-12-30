# Google ADK: three edits of one file in one response, one is left

When a model edits one file several times in the same response, every `EditFile` call of `EnvironmentToolset` answers `ok`, but the file has only one of the edits. ADK runs the calls of one response at the same time. Each call reads the file, replaces its text and writes the whole file back, without the other edits.

```
pip install google-adk==2.17.1
python repro.py
```

No API key is needed: the model is scripted and sends three `EditFile` calls in one response. The environment is `LocalEnvironment` with a temporary folder.

Output with `google-adk==2.17.1`, and the same on `main` at c59d01d (which edit survives can differ):

```
EditFile: {'status': 'ok', 'message': 'Edited report.csv'}
EditFile: {'status': 'ok', 'message': 'Edited report.csv'}
EditFile: {'status': 'ok', 'message': 'Edited report.csv'}
answer:   All three invoices are marked as paid.
file:     ['jan1,open', 'feb1,open', 'mar1,paid']
```
