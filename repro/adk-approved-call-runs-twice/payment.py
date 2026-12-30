"""The user approves a payment and presses Stop while it runs. What happens next?

python payment.py resume   the app resumes the stopped invocation
python payment.py ask      the user asks whether the payment went through
"""
import asyncio
import sys
import warnings

from google.adk.agents import LlmAgent
from google.adk.apps import App, ResumabilityConfig
from google.adk.models import BaseLlm, LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools import FunctionTool
from google.genai import types

warnings.filterwarnings("ignore")
payments = []
started = asyncio.Event()


async def pay_invoice(invoice: str, amount: float) -> dict:
    """Pays an invoice."""
    payments.append((invoice, amount))  # the bank has the order now
    started.set()
    await asyncio.sleep(1)  # and takes a while to answer
    return {"status": "paid"}


class ScriptedModel(BaseLlm):
    """Asks for the payment, then says what it reads about it."""

    async def generate_content_async(self, llm_request, stream=False):
        parts = [p for c in llm_request.contents for p in c.parts]
        results = [p.function_response.response for p in parts if p.function_response]
        if results:
            part = types.Part(text=f"The model reads: {results[-1]}")
        else:
            part = types.Part.from_function_call(name="pay_invoice", args={"invoice": "42", "amount": 100})
        yield LlmResponse(content=types.Content(role="model", parts=[part]))


async def main():
    agent = LlmAgent(
        name="accountant",
        model=ScriptedModel(model="scripted"),
        tools=[FunctionTool(pay_invoice, require_confirmation=True)],
    )
    app = App(name="demo", root_agent=agent, resumability_config=ResumabilityConfig(is_resumable=True))
    runner = InMemoryRunner(app=app)
    session = await runner.session_service.create_session(app_name="demo", user_id="user")

    async def turn(part=None, **kwargs):
        message = types.Content(role="user", parts=[part]) if part else None
        events = runner.run_async(user_id="user", session_id=session.id, new_message=message, **kwargs)
        return [event async for event in events]

    def text(events):
        return " ".join(p.text for e in events if e.content for p in e.content.parts if p.text)

    events = await turn(types.Part(text="Pay invoice 42, 100 euros."))
    card = next(c for e in events for c in e.get_function_calls() if c.name == "adk_request_confirmation")
    yes = types.FunctionResponse(id=card.id, name=card.name, response={"confirmed": True})

    stop = asyncio.Event()
    approved = asyncio.create_task(turn(types.Part(function_response=yes), abort_signal=stop))
    await started.wait()
    stop.set()
    await approved
    print("after Stop, payments:", len(payments))

    if sys.argv[1:] == ["ask"]:
        print(text(await turn(types.Part(text="Did the payment go through?"))))
    else:
        print(text(await turn(invocation_id=events[0].invocation_id)))
    print("in the end, payments:", len(payments))


asyncio.run(main())
