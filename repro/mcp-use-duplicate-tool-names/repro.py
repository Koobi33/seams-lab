import asyncio, logging, os, sys
os.environ["MCP_USE_ANONYMIZED_TELEMETRY"] = "false"
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from mcp_use import MCPAgent, MCPClient
HERE = os.path.dirname(os.path.abspath(__file__))
want, bound = [], []
class Scripted(BaseChatModel):
    @property
    def _llm_type(self): return "scripted"
    def bind_tools(self, tools, **kw):
        bound[:] = [t.name for t in tools]; return self
    def _generate(self, messages, stop=None, run_manager=None, **kw):
        if want:
            msg = AIMessage(content="", tool_calls=[{"id": "c1", "name": want.pop(), "args": {}}])
        else:
            msg = AIMessage(content=next((str(m.content) for m in reversed(messages) if isinstance(m, ToolMessage)), "none"))
        return ChatResult(generations=[ChatGeneration(message=msg)])
warns = []
class Keep(logging.Handler):
    def emit(self, r):
        if r.levelno >= logging.WARNING and "telemetry" not in r.name: warns.append(r.getMessage())
logging.getLogger().addHandler(Keep())
async def main():
    cfg = {"mcpServers": {k: {"command": sys.executable, "args": [f"{HERE}/server.py", k]} for k in ("a", "b")}}
    try:
        MCPAgent(llm=Scripted(), client=MCPClient.from_dict(cfg), use_tool_prefixes=True)
        print("(a) use_tool_prefixes=True accepted")
    except TypeError as e:
        print("(a) TypeError:", e)
    for prefixes in ([False, True] if "--with" in sys.argv else [False]):
        client = MCPClient.from_dict(cfg)
        kw = {"use_tool_prefixes": True} if prefixes else {}
        agent = MCPAgent(llm=Scripted(), client=client, memory_enabled=False, **kw)
        await agent.initialize()
        await agent.run("list", max_steps=1)
        print(f"prefixes={prefixes} agent lists:", [t.name for t in agent._tools], "| model bound:", bound)
        for name in [n for n in bound if n.endswith("search")]:
            want.append(name)
            print(f"  call {name} ->", await agent.run("go", max_steps=3))
        print("  warnings:", [w for w in warns if "uplicate" in w])
        warns.clear()
        await client.close_all_sessions()
asyncio.run(main())
