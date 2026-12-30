"""The ADK server with a scripted agent, plus a log of what Pub/Sub delivered and what it got back. No model is called."""

import base64
import json
import os
import pathlib
import sys
import tempfile

import uvicorn
from google.adk.cli.fast_api import get_fast_api_app

AGENT = '''
import json
from collections import Counter
from google.adk.agents import LlmAgent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.genai import types

runs, paid = Counter(), Counter()


class ScriptedModel(BaseLlm):
    """The message says what happens: {"case": ..., "pay": pay first, "well_after": the run that works again}."""

    async def generate_content_async(self, llm_request, stream=False):
        texts = [part.text for content in llm_request.contents for part in content.parts if part.text]
        order = json.loads(texts[0])["data"]
        name, case = order["name"], order["case"]
        after_tool = any(part.function_response for part in llm_request.contents[-1].parts)
        if not after_tool:
            runs[name] += 1
            if order.get("pay"):
                call = types.Part.from_function_call(name="pay", args={"name": name})
                yield LlmResponse(content=types.ModelContent(call))
                return
        if case == "answers" or runs[name] > order.get("well_after", 1000):
            yield LlmResponse(content=types.ModelContent("Done."))
        elif case == "raises":
            raise RuntimeError("the model is down")
        else:
            candidate = types.Candidate(finish_reason=case)
            yield LlmResponse.create(types.GenerateContentResponse(candidates=[candidate]))


def pay(name: str) -> str:
    """Pay the invoice."""
    paid[name] += 1
    return "paid"


root_agent = LlmAgent(name="payer", model=ScriptedModel(model="scripted"), instruction="Pay the invoice.", tools=[pay])
'''

agents = pathlib.Path(tempfile.mkdtemp())
(agents / "payer").mkdir()
(agents / "payer" / "agent.py").write_text(AGENT)
sys.path.insert(0, str(agents))
# Cloud Run lets only the push subscription's service account in, so there is nothing left to verify here.
app = get_fast_api_app(agents_dir=str(agents), web=False, trigger_sources=["pubsub"], trigger_auth_verifier=lambda request: None)
deliveries = []


@app.middleware("http")
async def log(request, call_next):
    body = json.loads(await request.body()) if request.url.path.endswith("/trigger/pubsub") else None
    response = await call_next(request)
    if body:
        data = json.loads(base64.b64decode(body["message"]["data"]))
        deliveries.append({"name": data["name"], "attempt": body.get("deliveryAttempt"), "status": response.status_code})
    return response


@app.get("/report")
def report():
    from payer.agent import paid

    return {"deliveries": deliveries, "paid": paid}


uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8080)))
