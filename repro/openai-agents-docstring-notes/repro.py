import asyncio
from importlib.metadata import version

from agents import Agent, Runner, function_tool
from agents.testing import ScriptedModel, assistant_message


@function_tool
def refund(order_id: str) -> str:
    """Refund an order.

    Important:
        Only call this after the customer has confirmed the amount.

    Args:
        order_id: The order to refund.

    Never use this for gift cards.
    """
    return "ok"


async def main():
    model = ScriptedModel([[assistant_message("hi")]])
    await Runner.run(Agent(name="support", model=model, tools=[refund]), "hello")
    print(version("openai-agents"), repr(model.last_call.tools[0].description))


asyncio.run(main())
