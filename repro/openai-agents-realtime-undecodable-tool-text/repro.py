"""A voice agent whose tool returns text cut in the middle of an emoji. A local WebSocket server stands in for the API."""

import asyncio
import json
from importlib.metadata import version

from websockets.asyncio.server import serve

from agents import function_tool
from agents.realtime import RealtimeAgent, RealtimeRunner

SESSION = {"type": "realtime", "object": "realtime.session", "id": "sess_1", "model": "gpt-realtime"}
CALL = {"id": "i1", "type": "function_call", "status": "completed", "call_id": "c1", "name": "last_message", "arguments": "{}"}


@function_tool
def last_message() -> str:
    # What a chat API returns when it cuts previews at 14 UTF-16 units: the emoji is two units long.
    print("the tool runs")
    return json.loads(r'"See you at 8 \ud83d"')


async def api(ws) -> None:
    """Asks for the tool on the first response.create, answers with text on the next one."""

    async def send(type_: str, **data) -> None:
        await ws.send(json.dumps({"type": type_, "event_id": "e", **data}))

    output = None
    await send("session.created", session=SESSION)
    async for raw in ws:
        event = json.loads(raw)
        if event["type"] == "session.update":
            await send("session.updated", session=SESSION)
        if event["type"] == "conversation.item.create" and event["item"]["type"] == "function_call_output":
            output = event["item"]["output"]
        if event["type"] == "response.create":
            text = [{"type": "output_text", "text": f"They wrote: {output}"}]
            item = {"id": "i2", "type": "message", "role": "assistant", "status": "completed", "content": text} if output else CALL
            response = {"object": "realtime.response", "id": f"resp_{item['id']}", "output": []}
            await send("response.created", response={**response, "status": "in_progress"})
            await send("response.output_item.done", response_id=response["id"], output_index=0, item=item)
            await send("response.done", response={**response, "status": "completed", "output": [item]})


async def main() -> None:
    print("openai-agents", version("openai-agents"))
    agent = RealtimeAgent(name="front desk", tools=[last_message])
    async with serve(api, "127.0.0.1", 0) as server:
        config = {"url": f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}", "api_key": "x"}
        async with await RealtimeRunner(agent).run(model_config=config) as session:
            await session.send_message("What did room 12 write?")
            try:
                async with asyncio.timeout(5):
                    async for event in session:
                        if event.type == "error":
                            print("error event:", event.error)
                        if event.type == "history_added" and getattr(event.item, "role", None) == "assistant":
                            return print("the agent says:", event.item.content[0].text)
            except TimeoutError:
                print("the agent says nothing")


asyncio.run(main())
