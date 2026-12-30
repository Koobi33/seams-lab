"""The agent pays an invoice and then the run fails. How many times is it paid by the time Pub/Sub gets a 200?

python payment.py            the agent as it is
python payment.py --wrapped  the agent inside FailOnErrorEvent, the workaround for releases without a fix
"""

import logging
import os
import pathlib
import sys
import tempfile
import warnings
from importlib.metadata import version

warnings.filterwarnings("ignore")

from fastapi.testclient import TestClient
from google.adk.cli.fast_api import get_fast_api_app

logging.disable(logging.CRITICAL)

AGENT = '''
import os
from google.adk.agents import BaseAgent, LlmAgent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.adk.tools import ToolContext
from google.genai import types

paid = []


class FailOnErrorEvent(BaseAgent):
    async def _run_async_impl(self, ctx):
        failed = False
        async for event in self.sub_agents[0].run_async(ctx):
            yield event
            if event.error_code or event.error_message:
                failed = True
            elif event.content and event.content.parts:
                failed = False
        if failed:
            raise RuntimeError("The run ended in an error event.")


class ScriptedModel(BaseLlm):
    async def generate_content_async(self, llm_request, stream=False):
        case = os.environ["CASE"]
        if not any(part.function_response for part in llm_request.contents[-1].parts):
            call = types.Part.from_function_call(name="pay", args={"invoice": "A-107"})
            yield LlmResponse(content=types.ModelContent(call))
        elif case == "raises":
            raise RuntimeError("the model is down")
        elif case == "answers":
            yield LlmResponse(content=types.ModelContent("Paid."))
        else:
            candidate = types.Candidate(finish_reason=case)
            yield LlmResponse.create(types.GenerateContentResponse(candidates=[candidate]))


def pay(invoice: str, tool_context: ToolContext) -> str:
    """Pay an invoice."""
    delivery = tool_context.state["trigger_delivery"]
    key = (delivery["subscription"], delivery["id"], invoice)
    if os.environ["KEYED"] and key in paid:
        return "already paid"
    paid.append(key)
    return "paid"


root_agent = LlmAgent(name="payer", model=ScriptedModel(model="scripted"), instruction="Pay the invoice.", tools=[pay])
if os.environ["WRAPPED"]:
    root_agent = FailOnErrorEvent(name="app", sub_agents=[root_agent])
'''

os.environ["WRAPPED"] = "1" if "--wrapped" in sys.argv else ""
agents = pathlib.Path(tempfile.mkdtemp())
(agents / "payer").mkdir()
(agents / "payer" / "agent.py").write_text(AGENT)
sys.path.insert(0, str(agents))
app = get_fast_api_app(agents_dir=str(agents), web=False, trigger_sources=["pubsub"], trigger_auth_verifier=lambda request: None)


def deliver_until_acknowledged(client, case, message_id):
    """Pub/Sub repeats the message until it gets a 200. The model is well again on the third delivery."""
    message = {"message": {"data": "SW52b2ljZSBBLTEwNw==", "messageId": message_id}, "subscription": "projects/p/subscriptions/invoices"}
    codes = []
    while 200 not in codes:
        os.environ["CASE"] = case if len(codes) < 2 else "answers"
        codes.append(client.post("/apps/payer/trigger/pubsub", json=message).status_code)
    return codes


print("google-adk", version("google-adk"), "wrapped" if os.environ["WRAPPED"] else "")
with TestClient(app) as client:
    from payer.agent import paid

    for keyed in ("", "1"):
        os.environ["KEYED"] = keyed
        print("\npay() skips a delivery it has paid for" if keyed else "\npay() pays on every call")
        for case, title in {"answers": "the model answers", "raises": "the model raises", "SAFETY": "no content, SAFETY", "STOP": "no content, STOP"}.items():
            paid.clear()
            codes = deliver_until_acknowledged(client, case, f"{case}{keyed}")
            print(f"  paid, then {title:20} {str(codes):16} paid {len(paid)}x")
