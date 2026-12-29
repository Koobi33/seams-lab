"""One Pub/Sub message, eight ways the run can end. What does ADK's trigger endpoint tell Pub/Sub?"""

import logging
import os
import pathlib
import sys
import tempfile
import threading
import time
import warnings
from importlib.metadata import version

warnings.filterwarnings("ignore")

import uvicorn
from fastapi.testclient import TestClient
from google.adk.a2a.utils.agent_to_a2a import to_a2a
from google.adk.cli.fast_api import get_fast_api_app

logging.disable(logging.CRITICAL)
PORT = 8765

PAYER = '''
import os
from google.adk.agents import LlmAgent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.genai import types

class ScriptedModel(BaseLlm):
    async def generate_content_async(self, llm_request, stream=False):
        case = os.environ["CASE"]
        if case == "raises":
            raise RuntimeError("the model is down")
        if case == "answers":
            candidate = types.Candidate(content=types.Content(role="model", parts=[types.Part(text="Done.")]), finish_reason="STOP")
        else:
            candidate = types.Candidate(finish_reason=case)
        yield LlmResponse.create(types.GenerateContentResponse(candidates=[candidate]))

root_agent = LlmAgent(name="payer", model=ScriptedModel(model="scripted"), instruction="Pay the invoice.")
'''

REMOTE = '''
from google.adk.agents.remote_a2a_agent import RemoteA2aAgent

root_agent = RemoteA2aAgent(name="remote", agent_card="http://127.0.0.1:%d/.well-known/agent-card.json")
'''

# The remote agent is the payer over A2A. Nothing listens on port 9.
agents = pathlib.Path(tempfile.mkdtemp())
for name, code in {"payer": PAYER, "remote_payer": REMOTE % PORT, "remote_down": REMOTE % 9}.items():
    (agents / name).mkdir()
    (agents / name / "agent.py").write_text(code)

sys.path.insert(0, str(agents))
from payer.agent import root_agent as payer

server = uvicorn.Server(uvicorn.Config(to_a2a(payer, port=PORT), port=PORT, log_level="critical"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.1)

app = get_fast_api_app(agents_dir=str(agents), web=False, trigger_sources=["pubsub"], trigger_auth_verifier=lambda request: None)
message = {"message": {"data": "SW52b2ljZSBBLTEwNw==", "messageId": "1"}, "subscription": "projects/p/subscriptions/invoices"}


def deliver(agent, case, title):
    os.environ["CASE"] = case
    response = client.post(f"/apps/{agent}/trigger/pubsub", json=message)
    print(f"{title:37}", response.status_code, response.text)


print("google-adk", version("google-adk"))
with TestClient(app) as client:
    for case in ("answers", "raises", "MALFORMED_FUNCTION_CALL", "SAFETY", "MAX_TOKENS", "STOP"):
        deliver("payer", case, f"the model {case}" if case.islower() else f"no content, {case}")
    deliver("remote_payer", "raises", "remote agent's model raises")
    deliver("remote_down", "", "remote agent is down")
