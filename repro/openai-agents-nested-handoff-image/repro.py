import asyncio
from importlib.metadata import version

from agents import Agent, RunConfig, Runner
from agents.testing import ScriptedModel, assistant_message, function_call

IMAGE = "data:image/png;base64," + "iVBORw0KGgo" * 2000


async def main():
    billing_model = ScriptedModel([[assistant_message("done")]])
    billing = Agent(name="billing", model=billing_model)
    triage = Agent(
        name="triage",
        model=ScriptedModel([[function_call("transfer_to_billing", {}, call_id="h1")]]),
        handoffs=[billing],
    )
    content = [
        {"type": "input_text", "text": "What is wrong with this invoice?"},
        {"type": "input_image", "image_url": IMAGE, "detail": "auto"},
    ]
    await Runner.run(
        triage,
        [{"role": "user", "content": content}],
        run_config=RunConfig(nest_handoff_history=True),
    )
    print("openai-agents", version("openai-agents"))
    for item in billing_model.last_call.input:
        body = item.get("content")
        images = [p for p in body if p["type"] == "input_image"] if isinstance(body, list) else []
        print(item.get("role") or item["type"], "| image parts:", len(images), "| base64 in text:", isinstance(body, str) and IMAGE in body)


asyncio.run(main())
