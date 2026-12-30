"""The turns of repro.py with a scripted model: prints the input of the last request. No API key needed."""

import asyncio

from openai.types.responses import ResponseToolSearchCall, ResponseToolSearchOutputItem

from agents import set_tracing_disabled
from agents.testing import ScriptedModel, assistant_message, function_call
from repro import main

set_tracing_disabled(True)
tool = {"type": "function", "name": "list_requests", "parameters": {}, "defer_loading": True}
namespace = {"type": "namespace", "name": "hr", "description": "...", "tools": [tool]}
server = {"execution": "server", "status": "completed"}
search = ResponseToolSearchCall(id="tsc_1", type="tool_search_call", arguments={}, **server)
found = ResponseToolSearchOutputItem.model_validate(
    {"id": "tso_1", "type": "tool_search_output", "tools": [namespace], **server}
)
call = function_call("list_requests", {}, call_id="call_1").model_copy(update={"namespace": "hr"})
forced_call = function_call("list_requests", {}, call_id="call_2")
answer = [assistant_message("ok")]
model = ScriptedModel([[search, found, call], answer, [forced_call], answer, answer])

asyncio.run(main(model))
for item in model.last_call.input:
    if item.get("type") == "function_call":
        print("function_call", {"name": item["name"], "namespace": item.get("namespace")})
    else:
        print(item.get("type") or item["role"])
