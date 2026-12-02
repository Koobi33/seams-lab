# Feed the captured AI SDK v6 Responses request into Inspect's bridge conversion.
import json, sys
from inspect_ai.agent._bridge.responses_impl import messages_from_responses_input

body = json.load(open(sys.argv[1]))
for m in messages_from_responses_input(body["input"], tools=[]):
    print(f"{m.role:9} {m.text!r}")
