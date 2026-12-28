import asyncio
import logging
import os
from importlib.metadata import version

import httpx2
from openai import AsyncOpenAI

from agents import Agent, OpenAIResponsesModel, Runner, SQLiteSession, function_tool, set_tracing_disabled

logging.disable(logging.CRITICAL)
set_tracing_disabled(True)


@function_tool
def list_receipts() -> str:
    # What os.listdir() returns on Linux for a file name saved in Latin-1.
    return "\n".join(["hotel.pdf", os.fsdecode(b"caf\xe9.pdf")])


def provider(request: httpx2.Request) -> httpx2.Response:
    """Stands in for the API: asks for the tool once, then answers with text."""
    if b"function_call_output" in request.content:
        text = {"type": "output_text", "text": "ok", "annotations": []}
        output = {"type": "message", "id": "m1", "role": "assistant", "status": "completed", "content": [text]}
    else:
        output = {"type": "function_call", "id": "f1", "call_id": "c1", "name": "list_receipts", "arguments": "{}"}
    response = {"id": "r1", "object": "response", "created_at": 0, "model": "m", "output": [output]}
    return httpx2.Response(200, json=response | {"parallel_tool_calls": True, "tool_choice": "auto", "tools": []})


async def main() -> None:
    print("openai-agents", version("openai-agents"))
    http = httpx2.AsyncClient(transport=httpx2.MockTransport(provider))
    model = OpenAIResponsesModel("m", AsyncOpenAI(api_key="x", http_client=http))
    agent = Agent(name="support", model=model, tools=[list_receipts])
    session = SQLiteSession("olga")
    for text in ["Which receipts do I have?", "Never mind. When do you open?", "Hello?"]:
        try:
            print(text, "->", (await Runner.run(agent, text, session=session)).final_output)
        except Exception as error:
            print(text, "->", type(error).__name__, error)


asyncio.run(main())
