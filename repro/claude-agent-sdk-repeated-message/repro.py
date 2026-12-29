"""A worker answers a message and dies before it can acknowledge it. The queue delivers the message again."""
import asyncio
import os
import tempfile
import uuid

import model
from claude_agent_sdk import ClaudeAgentOptions, HookMatcher, PermissionResultAllow, ResultMessage, create_sdk_mcp_server, query, tool

HOME = tempfile.mkdtemp()  # a clean Claude Code: no login, no settings, no network
ENV = {"HOME": HOME, "CLAUDE_CONFIG_DIR": HOME, "ANTHROPIC_BASE_URL": model.start(), "ANTHROPIC_API_KEY": "not-used", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}
WAIT = 15


@tool("order_status", "The status of an order", {"order": str})
async def order_status(args):
    return {"content": [{"type": "text", "text": "open"}]}


async def hook(input_data, tool_use_id, context):
    return {}


async def allow(name, args, context):
    return PermissionResultAllow()


APPS = {
    "plain": {},
    "with a tool": {"mcp_servers": {"shop": create_sdk_mcp_server("shop", tools=[order_status])}},
    "with a hook": {"hooks": {"PreToolUse": [HookMatcher(hooks=[hook])]}},
    "with can_use_tool": {"can_use_tool": allow},
}


async def handle(message_id, text, app, session=None):
    async def prompt():
        yield {"type": "user", "uuid": message_id, "message": {"role": "user", "content": text}, "parent_tool_use_id": None}

    answer = None
    async with asyncio.timeout(WAIT):
        async for message in query(prompt=prompt(), options=ClaudeAgentOptions(resume=session, env=ENV, cwd=HOME, setting_sources=[], **app)):
            if isinstance(message, ResultMessage):
                answer, session = message.result, message.session_id
    return answer, session


async def main():
    for name, app in APPS.items():
        message_id = str(uuid.uuid4())
        answer, session = await handle(message_id, "Where is my order?", app)
        calls = model.Model.calls
        try:
            again, _ = await handle(message_id, "Where is my order?", app, session)
            outcome = f"query() returned, result {again}"
        except TimeoutError:
            outcome = f"query() has not returned after {WAIT} s"
        print(f"{name:18} first delivery: {answer!r}; second delivery: {outcome}, {model.Model.calls - calls} model calls")


asyncio.run(main())
