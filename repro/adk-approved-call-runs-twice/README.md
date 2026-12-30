# Google ADK: an approved tool that was stopped halfway runs a second time

A payment tool has `require_confirmation=True`. The user approves it and presses Stop (`abort_signal`) while the tool runs. `adk web` sets the same signal when the tab is closed. ADK does not record that the call was cut off, because it takes the earlier "requires confirmation" placeholder for the answer of the call. Then:

- resuming the invocation runs the payment a second time;
- without a resume, the model reads that the payment still waits for the approval.

```
pip install google-adk==2.17.1
python payment.py resume
python payment.py ask
```

No API key is needed: the model is scripted. It asks for the payment and repeats what it reads about it.

Output with `google-adk==2.17.1`, and the same on `main` at c59d01d:

```
$ python payment.py resume
after Stop, payments: 1
The model reads: {'status': 'paid'}
in the end, payments: 2

$ python payment.py ask
after Stop, payments: 1
The model reads: {'error': 'This tool call requires confirmation, please approve or reject.'}
in the end, payments: 1
```

Expected: one payment, and the model reads `{'error': 'Invocation was aborted by client.'}`, as it does for a tool that needs no confirmation.
