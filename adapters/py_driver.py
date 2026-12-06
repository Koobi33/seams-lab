"""Drive a Python MCP client for bin/seams-lab.ts over JSON lines on stdin/stdout.

Usage: python adapters/py_driver.py <pydantic-ai|openai-agents> '<server command as JSON list>'
In:  {"op": "call", "id": 1, "name": "weather", "args": {...}} | {"op": "cancel", "id": 1} | {"op": "close"}
     | {"op": "extra", "id": 2, "method": "prompts.get", "arg": "name or URI"} (the client's prompts/resources API)
Out: {"ready": true, "version": "...", "extras": [...]} first, then {"id": 1, "ok": <value>} or {"id": 1, "error": "...", "kind": "..."}
Values are what the agent framework hands to the model, not the raw MCP result.
"""
import asyncio
import importlib.metadata as md
import json
import os
import sys
from datetime import timedelta

client_name, server_cmd = sys.argv[1], json.loads(sys.argv[2])
env = dict(os.environ)
# timeoutcancel scenario: the client's own request timeout in seconds, passed through each framework's public option.
TIMEOUT = float(os.environ["SEAMS_TIMEOUT_MS"]) / 1000 if os.environ.get("SEAMS_TIMEOUT_MS") else None


def opt(key, value=None):
    return {key: TIMEOUT if value is None else value} if TIMEOUT else {}


def out(obj):
    sys.stdout.write(json.dumps(obj, default=str) + "\n")
    sys.stdout.flush()


class Subs:
    """subscribe scenario, for frameworks that take a message_handler and expose the session.

    Updates reach the runner as {"event": ...} lines. The subscription is resources/subscribe on a 2025-era
    session and a subscriptions/listen stream on 2026-07-28 (mcp 2.x tees its events to message_handler);
    the stream is held in its own task so unsubscribe can end it from another one.
    """

    def __init__(self):
        self.stop = None

    async def handler(self, message):
        root = getattr(message, "root", message)
        method = getattr(root, "method", None)
        if method == "notifications/resources/updated":
            out({"event": {"kind": "updated", "uri": str(root.params.uri)}})
        elif method == "notifications/resources/list_changed":
            out({"event": {"kind": "list_changed"}})

    async def subscribe(self, session, uri):
        if getattr(session, "protocol_version", None) != "2026-07-28":
            return await session.subscribe_resource(uri)
        from mcp.client.subscriptions import listen

        ready, self.stop = asyncio.get_running_loop().create_future(), asyncio.Event()

        async def hold():
            try:
                async with listen(session, resource_subscriptions=[uri], resources_list_changed=True):
                    ready.set_result({})
                    await self.stop.wait()
            except BaseException as e:
                if not ready.done():
                    ready.set_exception(e)

        self.task = asyncio.create_task(hold())
        return await ready

    async def unsubscribe(self, session, uri):
        if self.stop is None:
            return await session.unsubscribe_resource(uri)
        self.stop.set()
        await self.task
        return {}

    def extras(self, session):
        return {"resources.subscribe": lambda uri: self.subscribe(session(), uri), "resources.unsubscribe": lambda uri: self.unsubscribe(session(), uri)}


async def open_pydantic_ai():
    from fastmcp.client.transports import StdioTransport
    from pydantic_ai.mcp import MCPToolset

    subs = Subs()
    if isinstance(server_cmd, dict):
        toolset = MCPToolset(server_cmd["url"], message_handler=subs.handler, **opt("read_timeout"))
    else:
        toolset = MCPToolset(StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env, keep_alive=True), message_handler=subs.handler, **opt("read_timeout"))
    await toolset.__aenter__()

    async def call(name, args):
        return await toolset.direct_call_tool(name, args)

    extras = {
        "prompts.list": toolset.list_prompts,
        "prompts.get": toolset.get_prompt,
        "resources.list": toolset.list_resources,
        "resources.templates": toolset.list_resource_templates,
        "resources.read": toolset.read_resource,
        # The toolset's own FastMCP client (MCPToolset.client) carries the session.
        **subs.extras(lambda: toolset.client.session),
    }
    return md.version("pydantic-ai-slim"), call, lambda: toolset.__aexit__(None, None, None), extras


async def open_openai_agents():
    from agents.mcp import MCPServerStdio, MCPServerStreamableHttp, MCPUtil
    from agents.run_context import RunContextWrapper
    from agents.tool_context import ToolContext

    subs = Subs()
    if isinstance(server_cmd, dict):
        server = MCPServerStreamableHttp({"url": server_cmd["url"]}, name="lab", message_handler=subs.handler, **opt("client_session_timeout_seconds"))
    else:
        server = MCPServerStdio({"command": server_cmd[0], "args": server_cmd[1:], "env": env}, name="lab", message_handler=subs.handler, **opt("client_session_timeout_seconds"))
    await server.connect()
    tools = {t.name: t for t in await MCPUtil.get_function_tools(server, convert_schemas_to_strict=False, run_context=RunContextWrapper(None), agent=None)}

    async def call(name, args):
        raw = json.dumps(args)
        ctx = ToolContext(context=None, tool_name=name, tool_call_id=f"c-{name}", tool_arguments=raw)
        result = await tools[name].on_invoke_tool(ctx, raw)
        # The default failure_error_function turns a failed call into this text for the model.
        if isinstance(result, str) and result.startswith("An error occurred while running the tool"):
            return {"status": "error", "text": result}
        return result

    extras = {
        "prompts.list": server.list_prompts,
        "prompts.get": server.get_prompt,
        "resources.list": server.list_resources,
        "resources.templates": server.list_resource_templates,
        "resources.read": server.read_resource,
        # MCPServer.session is the connected ClientSession.
        **subs.extras(lambda: server.session),
    }
    return md.version("openai-agents"), call, server.cleanup, extras


async def open_adk():
    # ADK runs tools inside an agent, so the driver plays the model: a scripted BaseLlm answers each
    # request with the calls the runner asked for and reads the function responses from the next one.
    from google.adk.agents import LlmAgent
    from google.adk.models.base_llm import BaseLlm
    from google.adk.models.llm_response import LlmResponse
    from google.adk.runners import InMemoryRunner
    from google.adk.tools.mcp_tool import McpToolset, StdioConnectionParams, StreamableHTTPConnectionParams
    from google.genai import types
    from mcp import StdioServerParameters

    queue: asyncio.Queue = asyncio.Queue()
    waiting: dict = {}

    class ScriptedLlm(BaseLlm):
        model: str = "scripted"

        async def generate_content_async(self, llm_request, stream=False):
            for content in llm_request.contents[-1:]:
                for part in content.parts or []:
                    fr = part.function_response
                    if fr and fr.id in waiting:
                        waiting.pop(fr.id).set_result(fr.response)
            item = await queue.get()
            if item is None:
                yield LlmResponse(content=types.Content(role="model", parts=[types.Part(text="done")]))
                return
            batch = [item]
            while not queue.empty():
                nxt = queue.get_nowait()
                if nxt is None:
                    queue.put_nowait(None)
                    break
                batch.append(nxt)
            parts = [types.Part(function_call=types.FunctionCall(id=i, name=n, args=a)) for i, n, a in batch]
            yield LlmResponse(content=types.Content(role="model", parts=parts))

    if isinstance(server_cmd, dict):
        # Over HTTP ADK uses sse_read_timeout as the session read timeout; "timeout" only bounds connecting.
        params = StreamableHTTPConnectionParams(url=server_cmd["url"], **opt("sse_read_timeout"))
    else:
        # ADK uses this as the stdio session read timeout too (5 s by default).
        params = StdioConnectionParams(server_params=StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env), **opt("timeout"))
    toolset = McpToolset(connection_params=params)
    agent = LlmAgent(name="lab", model=ScriptedLlm(), tools=[toolset])
    runner = InMemoryRunner(agent=agent, app_name="seams")
    session = await runner.session_service.create_session(app_name="seams", user_id="u")

    async def drive():
        msg = types.Content(role="user", parts=[types.Part(text="Run the tools you are asked to.")])
        async for _ in runner.run_async(user_id="u", session_id=session.id, new_message=msg):
            pass

    run_task = asyncio.create_task(drive())
    next_id = iter(range(1, 10**9))

    async def call(name, args):
        call_id = f"call_{next(next_id)}"
        fut = asyncio.get_running_loop().create_future()
        waiting[call_id] = fut
        await queue.put((call_id, name, args))
        done, _ = await asyncio.wait({fut, run_task}, return_when=asyncio.FIRST_COMPLETED)
        if fut in done:
            result = fut.result()
            # ADK hands a failed call to the model as {"error": ...}.
            if isinstance(result, dict) and set(result) == {"error"}:
                return {"status": "error", "text": str(result["error"])}
            return result
        raise RuntimeError(f"agent run ended: {run_task.exception()!r}")

    async def close():
        await queue.put(None)
        try:
            await asyncio.wait_for(run_task, 10)
        except BaseException:
            pass
        await toolset.close()

    # McpToolset reads a resource by name after looking it up in list_resources (LoadMcpResourceTool's path).
    # Prompts: only McpInstructionProvider (get by name, no list), not driven.
    extras = {
        "resources.list": toolset.list_resources,
        "resources.read": lambda uri: toolset.read_resource(uri.removeprefix("lab://")),
    }
    return md.version("google-adk"), call, close, extras


async def open_crewai():
    from crewai.mcp import MCPClient
    from crewai.mcp.transports.http import HTTPTransport
    from crewai.mcp.transports.stdio import StdioTransport

    if isinstance(server_cmd, dict):
        transport = HTTPTransport(url=server_cmd["url"])
    else:
        transport = StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = MCPClient(transport, **opt("execution_timeout", int(TIMEOUT or 0)))
    await client.connect()

    async def call(name, args):
        result = await client.call_tool_result(name, args)
        return {"content": result.content, "isError": result.is_error}

    return md.version("crewai"), call, client.disconnect, {"prompts.list": client.list_prompts, "prompts.get": client.get_prompt}


async def open_llamaindex():
    # BasicMCPClient opens a new MCP session for every call (a new server process on stdio).
    from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

    if isinstance(server_cmd, dict):
        client = BasicMCPClient(server_cmd["url"], **opt("timeout"))
    else:
        client = BasicMCPClient(server_cmd[0], args=server_cmd[1:], env=env, **opt("timeout"))
    tools = {t.metadata.name: t for t in await McpToolSpec(client=client).to_tool_list_async()}

    async def call(name, args):
        out = await tools[name].acall(**args)
        if getattr(out, "is_error", False):
            return {"status": "error", "text": out.content}
        return {"text": out.content}

    async def close():
        pass

    # include_resources=True: McpToolSpec turns each listed resource into a tool for the agent.
    async def resource_tools():
        tools = await McpToolSpec(client=client, include_resources=True).to_tool_list_async()
        return {t.metadata.name: t for t in tools if t.metadata.name not in ("first_page_tool", "second_page_tool")}

    async def read(uri):
        tool = (await resource_tools()).get(uri.removeprefix("lab://"))
        if not tool:
            raise KeyError(f"no resource tool for {uri}")
        return {"text": (await tool.acall()).content}

    extras = {
        "prompts.list": client.list_prompts,
        "prompts.get": client.get_prompt,
        "resources.list": resource_tools,
        "resources.read": read,
    }
    return md.version("llama-index-tools-mcp"), call, close, extras


async def open_smolagents():
    # smolagents' MCPClient is synchronous: mcpadapt runs the MCP session on its own thread.
    from mcp import StdioServerParameters
    from smolagents import MCPClient

    if isinstance(server_cmd, dict):
        params = {"url": server_cmd["url"], "transport": "streamable-http"}
    else:
        params = StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = MCPClient(params, structured_output=False, **opt("adapter_kwargs", {"client_session_timeout_seconds": TIMEOUT}))
    tools = {t.name: t for t in client.get_tools()}

    async def call(name, args):
        return {"text": str(await asyncio.to_thread(lambda: tools[name](**args)))}

    async def close():
        await asyncio.to_thread(client.disconnect)

    return md.version("smolagents"), call, close


async def open_agno():
    from agno.tools.mcp import MCPTools

    if isinstance(server_cmd, dict):
        tools = MCPTools(url=server_cmd["url"], transport="streamable-http", **opt("timeout_seconds"))
    else:
        tools = MCPTools(command=" ".join(server_cmd), env=env, **opt("timeout_seconds"))
    await tools.connect()

    async def call(name, args):
        result = await tools.functions[name].entrypoint(**args)
        text = str(getattr(result, "content", result))
        # Agno hands a failed call to the model as text with this prefix.
        if text.startswith("Error from MCP tool") or (text.startswith("MCP tool '") and "' failed: " in text):
            return {"status": "error", "text": text}
        return {"text": text}

    return md.version("agno"), call, tools.close


async def open_semantic_kernel():
    from semantic_kernel.connectors.mcp import MCPStdioPlugin, MCPStreamableHttpPlugin

    if isinstance(server_cmd, dict):
        plugin = MCPStreamableHttpPlugin(name="lab", url=server_cmd["url"], **opt("request_timeout", int(TIMEOUT or 0)))
    else:
        plugin = MCPStdioPlugin(name="lab", command=server_cmd[0], args=server_cmd[1:], env=env, **opt("request_timeout", int(TIMEOUT or 0)))
    await plugin.connect()

    async def call(name, args):
        contents = await plugin.call_tool(name, **args)
        return {"text": "\n".join(str(c) for c in contents)}

    # load_prompts (on by default) registers each listed prompt as a kernel function of the plugin.
    from semantic_kernel.functions import KernelPlugin

    def functions():
        return KernelPlugin.from_object("lab", plugin).functions

    async def get(name):
        if name not in functions():
            raise KeyError(f"no kernel function for prompt {name}")
        return {"text": "\n".join(str(m) for m in await getattr(plugin, name)())}

    extras = {"prompts.list": lambda: asyncio.sleep(0, list(functions())), "prompts.get": get}
    return md.version("semantic-kernel"), call, plugin.close, extras


async def open_haystack():
    from haystack_integrations.tools.mcp import MCPToolset, StdioServerInfo, StreamableHttpServerInfo

    if isinstance(server_cmd, dict):
        info = StreamableHttpServerInfo(url=server_cmd["url"])
    else:
        info = StdioServerInfo(command=server_cmd[0], args=server_cmd[1:], env=env)
    toolset = await asyncio.to_thread(lambda: MCPToolset(info, eager_connect=True, **opt("invocation_timeout")))
    tools = {t.name: t for t in toolset}

    async def call(name, args):
        tool = tools[name]
        if hasattr(tool, "ainvoke"):
            return {"text": str(await tool.ainvoke(**args))}
        return {"text": str(await asyncio.to_thread(lambda: tool.invoke(**args)))}

    async def close():
        await asyncio.to_thread(toolset.close)

    return md.version("mcp-haystack"), call, close


async def open_openhands():
    # OpenHands SDK runs MCP on its own loop and calls tools synchronously.
    os.environ.setdefault("OPENHANDS_SUPPRESS_BANNER", "1")
    from openhands.sdk.mcp import MCPServer, create_mcp_tools
    from openhands.sdk.mcp.tool import MCPToolAction

    if isinstance(server_cmd, dict):
        server = MCPServer(url=server_cmd["url"], transport="http", **opt("timeout", (TIMEOUT or 0) * 1000))
    else:
        # The value goes as is to fastmcp's MCPConfig, where "timeout" is in milliseconds.
        server = MCPServer(command=server_cmd[0], args=server_cmd[1:], env=env, **opt("timeout", (TIMEOUT or 0) * 1000))
    client = await asyncio.to_thread(create_mcp_tools, {"lab": server})
    tools = {t.name: t for t in client.tools}

    async def call(name, args):
        obs = await asyncio.to_thread(lambda: tools[name](MCPToolAction(data=args)))
        text = "\n".join(c.text for c in obs.to_llm_content if getattr(c, "text", None))
        return {"status": "error", "text": text} if obs.is_error else {"text": text}

    async def close():
        closer = getattr(client, "close", None) or getattr(client, "sync_close", None)
        if closer:
            await asyncio.to_thread(closer)

    return md.version("openhands-sdk"), call, close


async def open_strands():
    from mcp import StdioServerParameters, stdio_client
    from strands.tools.mcp import MCPClient

    if isinstance(server_cmd, dict):
        client = MCPClient(url=server_cmd["url"], auto_reconnect=os.environ.get("SEAMS_STRANDS_RECONNECT") == "1")
    else:
        params = StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env)
        client = MCPClient(lambda: stdio_client(params))
    await asyncio.to_thread(client.start)
    counter = iter(range(1, 10**9))

    async def call(name, args):
        # Same call MCPAgentTool makes for the agent (no timeout unless the tool sets one).
        result = await client.call_tool_async(f"t{next(counter)}", name, args, **opt("read_timeout_seconds", timedelta(seconds=TIMEOUT or 0)))
        content = result.get("content", [])
        text = "\n".join(c.get("text", "") if isinstance(c, dict) else str(c) for c in content)
        if result.get("status") == "error":
            return {"status": "error", "text": text}
        # Keep non-text blocks (image, document) so content scenarios can see what reached the agent.
        others = [c for c in content if not (isinstance(c, dict) and set(c) == {"text"})]
        return {"text": text, "other": repr(others) if others else None, "structured": result.get("structuredContent")}

    # Public sync API; list_* take an explicit pagination_token.
    extras = {
        "prompts.list": lambda: asyncio.to_thread(client.list_prompts_sync),
        "prompts.get": lambda name: asyncio.to_thread(client.get_prompt_sync, name, {}),
        "resources.list": lambda: asyncio.to_thread(client.list_resources_sync),
        "resources.templates": lambda: asyncio.to_thread(client.list_resource_templates_sync),
        "resources.read": lambda uri: asyncio.to_thread(client.read_resource_sync, uri),
    }
    return md.version("strands-agents"), call, lambda: asyncio.to_thread(client.stop, None, None, None), extras


async def open_camel():
    from camel.utils.mcp_client import create_mcp_client

    if isinstance(server_cmd, dict):
        config = {"url": server_cmd["url"]}
    else:
        config = {"command": server_cmd[0], "args": server_cmd[1:], "env": env}
    client = create_mcp_client(config, **opt("timeout"))
    await client.__aenter__()
    tools = {t.get_function_name(): t for t in client.get_tools()}

    async def call(name, args):
        # ChatAgent._aexecute_tool runs tool.func.async_call; the string is what the model sees.
        return {"text": str(await tools[name].func.async_call(**args))}

    return md.version("camel-ai"), call, lambda: client.__aexit__(None, None, None)


async def open_langchain_py():
    # langchain.mcp (langchain 1.x, beta): MCPAdapter over FastMCP; what create_agent runs for a tool call.
    import warnings

    warnings.filterwarnings("ignore")
    from fastmcp import Client
    from fastmcp.client.transports import StdioTransport
    from langchain.mcp import MCPAdapter

    target = server_cmd["url"] if isinstance(server_cmd, dict) else StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env, keep_alive=True)
    adapter = MCPAdapter(Client(target, **opt("timeout")) if TIMEOUT else target)
    await adapter.__aenter__()
    tools = {t.name: t for t in await adapter.list_tools()}

    async def call(name, args):
        msg = await tools[name].ainvoke({"type": "tool_call", "id": f"tc-{name}", "name": name, "args": args})
        # ToolMessage: content goes to the model, artifact (structuredContent) stays with the app.
        return {"status": msg.status, "content": msg.content, "artifact": msg.artifact}

    return md.version("langchain"), call, lambda: adapter.__aexit__(None, None, None)


async def open_mcp_use():
    # mcp-use: MCPClient + LangChainAdapter, the tools MCPAgent hands to the model.
    os.environ["MCP_USE_ANONYMIZED_TELEMETRY"] = "false"
    from mcp_use import MCPClient
    from mcp_use.agents.adapters import LangChainAdapter

    lab = {"url": server_cmd["url"]} if isinstance(server_cmd, dict) else {"command": server_cmd[0], "args": server_cmd[1:], "env": env}
    subs = Subs()
    client = MCPClient.from_dict({"mcpServers": {"lab": lab}}, message_handler=subs.handler)
    tools = {t.name: t for t in await LangChainAdapter().create_tools(client)}

    async def call(name, args):
        out = await tools[name].ainvoke(args)
        # A failed call reaches the model as format_error()'s dict: {"error": <exception class>, "details": ...}.
        if isinstance(out, dict) and "error" in out:
            return {"status": "error", "text": out.get("details"), "error": out["error"]}
        return {"text": out} if isinstance(out, str) else {"content": out}

    # What MCPAgent hands the model besides tools: one tool per listed resource and per listed prompt.
    async def as_tools(kind):
        return {t.name: t for t in await getattr(LangChainAdapter(), f"create_{kind}")(client)}

    async def use(kind, name, args):
        tool = (await as_tools(kind)).get(name)
        if not tool:
            raise KeyError(f"no {kind} tool named {name}")
        return {"content": await tool.ainvoke(args)}

    extras = {
        "prompts.list": lambda: as_tools("prompts"),
        "prompts.get": lambda name: use("prompts", name, {}),
        "resources.list": lambda: as_tools("resources"),
        "resources.read": lambda uri: use("resources", uri.removeprefix("lab://"), {"uri": uri}),
        # MCPClient takes a message_handler; the session's connector holds the ClientSession.
        **subs.extras(lambda: client.get_session("lab").connector.client_session),
    }
    return md.version("mcp-use"), call, client.close_all_sessions, extras


async def open_agentscope():
    # AgentScope 2.x: one MCPClient, stateful for stdio (required) and here for HTTP too; MCPTool is what the agent's Toolkit runs.
    from agentscope.mcp import HttpMCPConfig, MCPClient, StdioMCPConfig
    from agentscope.message import ToolResultState

    if isinstance(server_cmd, dict):
        config = HttpMCPConfig(url=server_cmd["url"])
    else:
        config = StdioMCPConfig(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = MCPClient(name="lab", is_stateful=True, mcp_config=config, **opt("execution_timeout"))
    await client.connect()
    tools = {t._tool.name: t for t in await client.list_tools()}

    async def call(name, args):
        chunk = await tools[name](**args)
        content = [b.model_dump(mode="json") for b in chunk.content]
        return {"status": "error", "content": content} if chunk.state == ToolResultState.ERROR else {"content": content}

    return md.version("agentscope"), call, client.close


async def main():
    version, call, close, *more = await {"agentscope": open_agentscope, "langchain-py": open_langchain_py, "mcp-use": open_mcp_use,"pydantic-ai": open_pydantic_ai, "openai-agents": open_openai_agents, "adk": open_adk, "crewai": open_crewai, "llamaindex": open_llamaindex, "smolagents": open_smolagents, "agno": open_agno, "semantic-kernel": open_semantic_kernel, "haystack": open_haystack, "openhands": open_openhands, "strands": open_strands, "camel": open_camel}[client_name]()
    extras = more[0] if more else {}
    out({"ready": True, "version": version, "extras": list(extras)})
    tasks = {}

    async def run(req_id, name, args, method=None):
        try:
            out({"id": req_id, "ok": await (extras[method](*([name] if name else [])) if method else call(name, args))})
        except asyncio.CancelledError:
            out({"id": req_id, "error": "cancelled", "kind": "CancelledError"})
        except BaseException as e:  # report everything the framework raises, including ExceptionGroup
            out({"id": req_id, "error": str(e) or type(e).__name__, "kind": type(e).__name__})

    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader()
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
    while line := await reader.readline():
        msg = json.loads(line)
        if msg["op"] == "call":
            tasks[msg["id"]] = asyncio.create_task(run(msg["id"], msg["name"], msg["args"]))
        elif msg["op"] == "extra":
            tasks[msg["id"]] = asyncio.create_task(run(msg["id"], msg.get("arg"), None, msg["method"]))
        elif msg["op"] == "cancel" and msg["id"] in tasks:
            tasks[msg["id"]].cancel()
        elif msg["op"] == "close":
            break
    for t in tasks.values():
        t.cancel()
    try:
        await asyncio.wait_for(close(), 5)
    except BaseException:
        pass


asyncio.run(main())
