"""Semantic Kernel MCP plugin: sampling fails when the server's model hint is not a kernel service_id.

    pip install "semantic-kernel[mcp]"
    python repro.py
"""
import asyncio
import sys

if sys.argv[1:] == ["server"]:
    from mcp.server.fastmcp import Context, FastMCP
    from mcp.types import ModelHint, ModelPreferences, SamplingMessage, TextContent

    mcp = FastMCP("lab")

    @mcp.tool()
    async def summarize(hint: str, ctx: Context) -> str:
        # A server asks the client's LLM for a completion, with a model hint as in the spec's example.
        prefs = ModelPreferences(hints=[ModelHint(name=hint)]) if hint else None
        try:
            r = await ctx.session.create_message(
                messages=[SamplingMessage(role="user", content=TextContent(type="text", text="Say hi"))],
                max_tokens=20,
                model_preferences=prefs,
            )
            return f"ok: model={r.model} text={r.content.text}"
        except Exception as e:
            return f"sampling failed: {e}"

    mcp.run()
    sys.exit()

from semantic_kernel import Kernel
from semantic_kernel.connectors.ai.chat_completion_client_base import ChatCompletionClientBase
from semantic_kernel.connectors.mcp import MCPStdioPlugin
from semantic_kernel.contents import AuthorRole, ChatMessageContent


class FakeChat(ChatCompletionClientBase):
    """Stands in for any chat service (OpenAI, Azure, ...)."""

    async def _inner_get_chat_message_contents(self, chat_history, settings):
        return [ChatMessageContent(role=AuthorRole.ASSISTANT, content="hi")]


async def main():
    kernel = Kernel()
    kernel.add_service(FakeChat(ai_model_id="gpt-4o", service_id="default"))
    async with MCPStdioPlugin(name="lab", command=sys.executable, args=[__file__, "server"], kernel=kernel, sampling_auto_approve=True) as plugin:
        for hint in ["", "claude-3-sonnet"]:
            result = await plugin.call_tool("summarize", hint=hint)
            print(f"hint={hint or '(none)'}: {[str(c) for c in result]}")


asyncio.run(main())
