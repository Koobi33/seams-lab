# Google ADK: the trigger endpoints answer "success" when the run ended in an error

ADK's Pub/Sub endpoint answers 200 when the model refused, sent a malformed function call or returned nothing, and when a remote A2A agent fails or is down. Pub/Sub then drops the message. The script posts one message per case to the endpoint and prints what Pub/Sub gets back.

```
pip install -r requirements.txt
python repro.py
```

`payment.py` is the case where the agent has already paid when the run fails. It repeats the message until the endpoint answers 200 and counts the payments, once with a tool that pays on every call and once with a tool that skips a delivery it has paid for (`trigger_delivery` in the session state). With `--wrapped` the agent runs inside a small `BaseAgent` that raises when the run ended in an error event, which is a workaround for the releases that answer 200.

```
python payment.py
python payment.py --wrapped
```

No API key is needed: the model is a stub.
