# Google ADK: a second Slack message while a tool runs, and the agent pays twice

`SlackRunner` starts a run for every message at once. The guest asks to pay the deposit and writes again while the payment runs. The session service refuses the result of the payment (`StaleSessionError`), so the agent says that the deposit is not paid and pays it again.

```
uv run --with 'google-adk[slack,db]==2.17.1' repro.py
```

```
guest: Please pay the deposit.
guest: Is breakfast included?
  agent: Breakfast is included.
  agent: Sorry, I encountered an error: The session has been modified in storage since it was loaded. Please reload the session before appending more events.
guest: Is the deposit paid?
  agent: The deposit is not paid.
guest: Then please pay the deposit.
  agent: The deposit is paid.
charged: 2
```

No Slack workspace and no API key needed: the Slack app and the model are stand-ins, `Runner` and `DatabaseSessionService` are real.
