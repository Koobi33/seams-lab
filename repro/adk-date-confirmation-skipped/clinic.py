"""Google ADK: a visit on a public holiday needs the receptionist's approval. On main it is booked without asking."""
import asyncio
import datetime

from google.adk.agents import LlmAgent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools import FunctionTool
from google.genai import types

HOLIDAYS = {"2027-01-01"}
bookings = []


class ScriptedModel(BaseLlm):
    """Asks for one booking, then answers."""

    async def generate_content_async(self, llm_request, stream=False):
        if llm_request.contents[-1].parts[0].function_response:
            part = types.Part(text="Your visit is booked.")
        else:
            part = types.Part.from_function_call(name="book", args={"day": "2027-01-01"})
        yield LlmResponse(content=types.Content(role="model", parts=[part]))


def book(day: datetime.date) -> str:
    """Books a visit to the clinic."""
    bookings.append(str(day))
    return "booked"


def on_a_holiday(day) -> bool:
    return day in HOLIDAYS


async def main():
    tool = FunctionTool(book, require_confirmation=on_a_holiday)
    agent = LlmAgent(name="clinic", model=ScriptedModel(model="scripted"), tools=[tool])
    events = await InMemoryRunner(agent=agent).run_debug("Book me for the 1st of January.", quiet=True)
    calls = [call.name for event in events for call in event.get_function_calls()]
    print("receptionist asked:", "adk_request_confirmation" in calls)
    print("bookings:", bookings)


asyncio.run(main())
