"""Resume sessions from the reference PostgresSessionStore. See README.md.

python repro.py jsonb   # the adapter as published
python repro.py json    # the same file with json instead of jsonb
"""

import asyncio
import json
import os
import pathlib
import sys
import tempfile
import types

import asyncpg
from claude_agent_sdk import AssistantMessage, ClaudeAgentOptions, ClaudeSDKClient, ResultMessage

COLUMN = sys.argv[1]
source = pathlib.Path("postgres_session_store.py").read_text()
if COLUMN == "json":
    source = source.replace("jsonb", "json")
adapter = types.ModuleType("adapter")
sys.modules["adapter"] = adapter
exec(source, adapter.__dict__)

cwd = pathlib.Path(tempfile.mkdtemp())
lines = [f"{i}: order A-{1000 + i}, two chairs, delivered to Porto" for i in range(400)]
(cwd / "orders.txt").write_text("\n".join(lines))


async def chat(store, *prompts, resume=None):
    """One client, a few messages. Prints what the first request of each got from the prompt cache."""
    options = ClaudeAgentOptions(
        session_store=store,
        resume=resume,
        cwd=cwd,
        model="haiku",
        allowed_tools=["Bash", "Read", "Write"],
        setting_sources=[],
        settings=json.dumps({"disableClaudeAiConnectors": True}),
    )
    print("  new client" + (", resumes from the store" if resume else ""))
    async with ClaudeSDKClient(options) as client:
        for prompt in prompts:
            await client.query(prompt)
            usage = None
            async for message in client.receive_response():
                if isinstance(message, AssistantMessage):
                    usage = usage or message.usage
                if isinstance(message, ResultMessage):
                    print("  >", prompt)
                    print("   ", " ".join((message.result or "").split())[:200])
                    print(f"    cache: {usage['cache_read_input_tokens']} read, {usage['cache_creation_input_tokens']} written")
                    session_id = message.session_id
    return session_id


async def main():
    pool = await asyncpg.create_pool(os.environ["SESSION_STORE_POSTGRES_URL"])
    store = adapter.PostgresSessionStore(pool=pool, table=f"repro_{COLUMN}")
    await store.create_schema()

    print(f"{COLUMN}: a command prints NUL")
    session = await chat(
        store,
        "My name is Olga. Just say ok.",
        "Run this command with Bash: find . -type f -print0",
        "My order number is A-1042. Just say ok.",
    )
    await chat(store, "What is my order number, and which command did you run for me?", resume=session)

    print(f"{COLUMN}: a tool call whose keys jsonb reorders")
    session = await chat(store, "Create note.txt with the text start, use Write. Then read orders.txt and tell me the last order number.")
    await chat(store, "Which city was it delivered to?", resume=session)
    await pool.close()


asyncio.run(main())
