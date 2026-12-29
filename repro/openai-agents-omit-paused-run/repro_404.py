"""The same case against a local stand-in for POST /v1/responses that has forgotten the old rs_ ids."""

import asyncio
import itertools
import json

import httpx2 as httpx
from agents import (
    Agent,
    OpenAIResponsesModel,
    RunConfig,
    Runner,
    RunState,
    SQLiteSession,
    function_tool,
    set_tracing_disabled,
)
from agents.run import CallModelData, ModelInputData
from openai import AsyncOpenAI, DefaultAsyncHttpxClient, NotFoundError

set_tracing_disabled(True)
numbers = itertools.count(1)
stored: set[str] = set()  # reasoning ids the API still has
deposits: list[float] = []


def responses_api(request: httpx.Request) -> httpx.Response:
    items = json.loads(request.content)["input"]
    for item in items:
        if item.get("type") == "reasoning" and item.get("id") and item["id"] not in stored:
            # Body of the live error from openai-agents-python issue 2020.
            message = f"Item with id '{item['id']}' not found."
            error = {"message": message, "type": "invalid_request_error", "param": "input", "code": None}
            return httpx.Response(404, json={"error": error})

    n = next(numbers)
    stored.add(f"rs_{n}")
    output: list[dict] = [{"type": "reasoning", "id": f"rs_{n}", "summary": []}]
    if "Order" in str(items[-1].get("content")):
        call = {"type": "function_call", "id": f"fc_{n}", "call_id": f"call_{n}", "status": "completed"}
        output.append({**call, "name": "pay_deposit", "arguments": "{}"})
    else:
        text = {"type": "output_text", "text": "Fine.", "annotations": []}
        message = {"type": "message", "id": f"msg_{n}", "role": "assistant", "status": "completed"}
        output.append({**message, "content": [text]})
    body = {"id": f"resp_{n}", "object": "response", "created_at": 0, "model": "gpt-5.5"}
    settings = {"parallel_tool_calls": True, "tool_choice": "auto", "tools": [], "status": "completed"}
    return httpx.Response(200, json={**body, **settings, "output": output})


@function_tool(needs_approval=True)
def pay_deposit() -> str:
    deposits.append(40.00)
    return "deposit 40.00 paid"


client = AsyncOpenAI(
    api_key="test",
    http_client=DefaultAsyncHttpxClient(transport=httpx.MockTransport(responses_api)),
)
agent = Agent(name="Bakery", model=OpenAIResponsesModel("gpt-5.5", client), tools=[pay_deposit])
omit = RunConfig(reasoning_item_id_policy="omit")


def drop_reasoning_ids(data: CallModelData) -> ModelInputData:
    items = [
        {k: v for k, v in item.items() if k != "id"} if item.get("type") == "reasoning" else item
        for item in data.model_data.input
    ]
    return ModelInputData(input=items, instructions=data.model_data.instructions)


async def attempt(what, run_input, session, run_config) -> None:
    before = len(deposits)
    try:
        result = await Runner.run(agent, run_input, session=session, run_config=run_config)
        answer = result.final_output
    except NotFoundError as error:
        answer = f"404 {error.body['message']}"
    print(f"{what}: {answer} Deposits taken in this step: {len(deposits) - before}")


async def approved_order_after_the_ids_are_gone():
    session = SQLiteSession("maria")
    await Runner.run(agent, "Hi", session=session)
    paused = await Runner.run(agent, "Order a cake", session=session)
    saved = paused.to_state().to_string()
    stored.clear()
    state = await RunState.from_string(agent, saved)
    state.approve(state.get_interruptions()[0])
    return session, state


async def main() -> None:
    session, state = await approved_order_after_the_ids_are_gone()
    await attempt("approve, omit", state, session, omit)
    state = await RunState.from_string(agent, state.to_string())
    await attempt("resume once more, omit", state, session, omit)
    await attempt("new message, omit", "Thanks", session, omit)

    session, state = await approved_order_after_the_ids_are_gone()
    workaround = RunConfig(call_model_input_filter=drop_reasoning_ids)
    await attempt("approve, call_model_input_filter", state, session, workaround)


asyncio.run(main())
