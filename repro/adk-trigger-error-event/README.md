# Google ADK: the trigger endpoints answer "success" when the run ended in an error

ADK's Pub/Sub endpoint answers 200 when the model refused, sent a malformed function call or returned nothing, and when a remote A2A agent fails or is down. Pub/Sub then drops the message. The script posts one message per case to the endpoint and prints what Pub/Sub gets back.

```
pip install -r requirements.txt
python repro.py
```

No API key is needed: the model is a stub.
