"""A tool is deferred on normal turns and top level on the turn that has to call it.

Uses the real API (OPENAI_API_KEY). sent_items.py runs the same turns without a key.
"""

import asyncio

from agents import (
    Agent,
    ModelSettings,
    Runner,
    SQLiteSession,
    ToolSearchTool,
    function_tool,
    tool_namespace,
)


def list_requests() -> str:
    """List the user's open leave requests."""
    return "10 to 14 February, waiting for approval"


def cancel_request(first_day: str) -> str:
    """Cancel the leave request that starts on this day."""
    return "cancelled"


def hr(*functions):
    tools = [function_tool(f, defer_loading=True) for f in functions]
    return tool_namespace(name="hr", description="The user's leave requests.", tools=tools)


async def main(model="gpt-6.2-sol"):
    normal = Agent(
        name="Assistant",
        instructions="Use the hr tools for questions about leave.",
        model=model,
        tools=[*hr(list_requests, cancel_request), ToolSearchTool()],
    )
    refresh = normal.clone(
        tools=[function_tool(list_requests), *hr(cancel_request), ToolSearchTool()],
        model_settings=ModelSettings(tool_choice="list_requests"),
    )
    session = SQLiteSession("chat")
    for agent, text in [
        (normal, "Which leave requests do I have?"),
        (refresh, "Check again."),
        (normal, "Thanks!"),
    ]:
        result = await Runner.run(agent, text, session=session)
        print(text, "->", result.final_output)


if __name__ == "__main__":
    asyncio.run(main())
