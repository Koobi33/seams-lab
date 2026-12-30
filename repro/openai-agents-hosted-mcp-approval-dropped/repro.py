"""The user approves a hosted MCP call, but the agent that resumes the run no longer has that server.

No API key needed: the model is scripted, and the script prints what the SDK sends.
"""

import asyncio

from openai.types.responses.response_output_item import McpApprovalRequest

from agents import Agent, HostedMCPTool, Runner, RunState, SQLiteSession, set_tracing_disabled
from agents.testing import ScriptedModel, assistant_message

set_tracing_disabled(True)


def build_agent(model, server_labels):
    tools = [
        HostedMCPTool(
            tool_config={
                "type": "mcp",
                "server_label": label,
                "server_url": "https://mcp.deepwiki.com/mcp",
                "require_approval": "always",
            }
        )
        for label in server_labels
    ]
    return Agent(name="Assistant", model=model, tools=tools)


async def main():
    request = McpApprovalRequest(
        id="mcpr_1",
        type="mcp_approval_request",
        server_label="deepwiki",
        name="ask_question",
        arguments="{}",
    )
    for later in (["deepwiki"], ["wiki"], []):
        model = ScriptedModel([[request], [assistant_message("ok")], [assistant_message("ok")]])
        session = SQLiteSession("chat")
        paused = await Runner.run(
            build_agent(model, ["deepwiki"]), "Ask DeepWiki about openai/codex", session=session
        )
        saved = paused.to_state().to_string()

        # Another web request: the app builds the agent again and the user approves.
        agent = build_agent(model, later)
        state = await RunState.from_string(agent, saved)
        for interruption in state.get_interruptions():
            state.approve(interruption)
        await Runner.run(agent, state, session=session)
        print(f"servers {later}")
        print("  resume sends:", [i.get("type") or i["role"] for i in model.last_call.input])
        await Runner.run(agent, "Hello?", session=session)
        print("  'Hello?' sends:", [i.get("type") or i["role"] for i in model.last_call.input])


asyncio.run(main())
