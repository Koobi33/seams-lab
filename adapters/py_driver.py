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

# The revision the conformance runner targets (set by bin/conformance-bridge.ts).
MODERN = os.environ.get("SEAMS_PROTOCOL_VERSION") == "2026-07-28"

client_name, server_cmd = sys.argv[1], json.loads(sys.argv[2])
env = dict(os.environ)
# timeoutcancel scenario: the client's own request timeout in seconds, passed through each framework's public option.
TIMEOUT = float(os.environ["SEAMS_TIMEOUT_MS"]) / 1000 if os.environ.get("SEAMS_TIMEOUT_MS") else None


# auth401: static HTTP headers ({"url": ..., "headers": {...}}), passed the way each framework takes them.
HEADERS = server_cmd.get("headers") if isinstance(server_cmd, dict) else None


def hdr(key="headers"):
    return {key: HEADERS} if HEADERS else {}


def opt(key, value=None):
    return {key: TIMEOUT if value is None else value} if TIMEOUT else {}


ELICIT = os.environ.get("SEAMS_ELICIT") == "1"
# roots scenario: the configured root URIs ("proj a"); extra "roots.set" replaces them with JSON [{dir, uri, name}].
root_uris = [os.environ["SEAMS_ROOTS_URI"]] if os.environ.get("SEAMS_ROOTS_URI") else []


def set_root_uris(arg):
    root_uris[:] = [r["uri"] for r in json.loads(arg)]


def mcp_roots():
    try:
        from mcp_types import Root
    except ImportError:
        from mcp.types import Root
    return [Root(uri=u, name=u.rstrip("/").split("/")[-1]) for u in root_uris]


def handler_done(kind, case):
    """srvcancel: a slow handler that ran to its end leaves a line in the event log (handlerDone in bin/seams-lab.ts)."""
    if case == "slow" and os.environ.get("SEAMS_HANDLER_LOG"):
        with open(os.environ["SEAMS_HANDLER_LOG"], "a") as f:
            f.write(f"handler done {kind} slow\n")


async def elicit_answer(message, mode=None):
    """elicit2 scenario: the same answer table as elicitAnswer in bin/seams-lab.ts."""
    import re

    m = re.search(r"seams-case=(\w+) tag=(\w+) delay=(\d+)", message or "")
    case, tag, delay = (m.group(1), m.group(2), int(m.group(3))) if m else ("", "", 0)
    await asyncio.sleep(delay / 1000)
    handler_done("elicitation", case)
    if case in ("decline", "cancel"):
        return case, None
    if case == "throw":
        raise RuntimeError("seams handler boom")
    if case == "url":
        return "accept", None
    if case == "invalid":
        return "accept", {"name": tag, "age": "thirty"}
    if case == "missing":
        return "accept", {"age": 30}
    return "accept", {"name": tag, "age": 30}


async def elicit_callback(context, params):
    """The MCP SDK's ElicitationFnT (ADK, Strands, mcp-use take it as elicitation_callback)."""
    try:
        from mcp_types import ElicitResult
    except ImportError:
        from mcp.types import ElicitResult
    action, content = await elicit_answer(params.message, getattr(params, "mode", None))
    return ElicitResult(action=action, content=content)


async def elicit_fastmcp(message, response_type, params, context):
    """FastMCP's ElicitationHandler (pydantic-ai's elicitation_handler, a FastMCP Client)."""
    from fastmcp.client.elicitation import ElicitResult

    action, content = await elicit_answer(message, getattr(params, "mode", None))
    return ElicitResult(action=action, content=content)


SAMPLING = os.environ.get("SEAMS_SAMPLING") == "1"


def mcp_type(name):
    try:
        import mcp_types as t
    except ImportError:
        import mcp.types as t
    return getattr(t, name)


def sample_echo(rest):
    """sampling scenario: the same echo as sampleEcho in bin/seams-lab.ts (base64url JSON of the params, no messages)."""
    import base64

    return "seams-echo " + base64.urlsafe_b64encode(json.dumps(rest, separators=(",", ":")).encode()).decode().rstrip("=")


def sample_case(text):
    import re

    m = re.search(r"seams-case=(\w+)", text or "")
    return m.group(1) if m else ""


async def sample_callback(context, params):
    """sampling scenario: the MCP SDK's SamplingFnT, same table as sampleAnswer in bin/seams-lab.ts."""
    raw = params.model_dump(by_alias=True, exclude_none=True, mode="json")
    case = sample_case(json.dumps(raw.get("messages")))
    if case == "throw":
        raise RuntimeError("seams sampling boom")
    if case == "slow":
        await asyncio.sleep(3)
    handler_done("sampling", case)
    rest = {k: v for k, v in raw.items() if k not in ("messages", "_meta", "meta", "task")}
    content = {"type": "image", "data": "ZmFrZXBuZw==", "mimeType": "image/png"} if case == "image" else {"type": "text", "text": sample_echo(rest)}
    return mcp_type("CreateMessageResult").model_validate({"role": "assistant", "content": content, "model": "seams-fake-model", "stopReason": "endTurn"})


async def sample_fastmcp(messages, params, context):
    """FastMCP's SamplingHandler (langchain.mcp takes a FastMCP Client)."""
    return await sample_callback(context, params)


def out(obj):
    sys.stdout.write(json.dumps(obj, default=str) + "\n")
    sys.stdout.flush()


# logging scenario: SEAMS_LOGGING=1 wires the framework's log callback; SEAMS_LOG_LEVEL is its log level option.
LOGGING = os.environ.get("SEAMS_LOGGING") == "1"
LOG_LEVEL = os.environ.get("SEAMS_LOG_LEVEL")


async def log_callback(params):
    """The MCP SDK's LoggingFnT (FastMCP's log_handler gets the same LoggingMessageNotificationParams)."""
    out({"event": {"kind": "log", "level": str(getattr(params.level, "value", params.level)), "logger": params.logger, "data": params.data}})


def complete_args(arg):
    """completion scenario: the runner's {ref, argument, context} as (ref model, argument, context_arguments)."""
    p = json.loads(arg)
    ref_type = "PromptReference" if p["ref"]["type"] == "ref/prompt" else "ResourceTemplateReference"
    return mcp_type(ref_type).model_validate(p["ref"]), p["argument"], (p.get("context") or {}).get("arguments")


def dump(v):
    return v.model_dump(mode="json", by_alias=True, exclude_none=True) if hasattr(v, "model_dump") else v


def jsonable(v):
    """resblob: keep bytes intact for the runner (json default=str would print a repr)."""
    import base64
    import dataclasses

    if isinstance(v, (bytes, bytearray)):
        return {"$bytes": base64.b64encode(v).decode()}
    if hasattr(v, "model_dump"):
        return jsonable(v.model_dump(mode="python", by_alias=True, exclude_none=True))
    if dataclasses.is_dataclass(v) and not isinstance(v, type):
        return {f.name: jsonable(getattr(v, f.name)) for f in dataclasses.fields(v)}
    if isinstance(v, dict):
        return {str(k): jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [jsonable(x) for x in v]
    return v


# toolmeta: call key -> the tool object the framework hands the model (extra "tools.list").
LISTED = {}


def describe_tool(t):
    """toolmeta: the tool definition as the framework holds it for the model, best effort per framework."""
    try:
        from langchain_core.tools import BaseTool

        if isinstance(t, BaseTool):
            from langchain_core.utils.function_calling import convert_to_openai_tool

            return convert_to_openai_tool(t)
    except ImportError:
        pass
    meta = getattr(t, "metadata", None)  # llamaindex ToolMetadata
    if meta is not None and hasattr(meta, "to_openai_tool"):
        return meta.to_openai_tool()
    for attr in ("get_openai_tool_schema", "to_openai_tool", "_get_declaration"):
        f = getattr(t, attr, None)
        if callable(f):
            return jsonable(f())
    for attr in ("tool_spec", "params_json_schema", "parameters", "inputs", "input_schema"):
        v = getattr(t, attr, None)
        if v is not None:
            return {"name": getattr(t, "name", None), "description": getattr(t, "description", None), attr: jsonable(v)}
    return jsonable(t)


def list_tools(tools):
    return asyncio.sleep(0, [{"key": k, "def": describe_tool(t)} for k, t in tools.items()])


async def raw_list(fn):
    """toolmeta: MCP tools as the client lists them, for clients that hand the model the inputSchema as is."""
    # crewai lists a sanitized name and keeps the server's in original_name, which its calls use.
    return [{"key": t.name if hasattr(t, "name") else t.get("original_name") or t["name"], "def": dump(t)} for t in await fn()]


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
    # roots: MCPToolset(roots=...) takes a RootsHandler; changes go out through its FastMCP client.
    roots_kw = {"roots": lambda ctx: list(root_uris)} if root_uris else {}
    # sampling: MCPToolset(sampling_model=...) with a FunctionModel standing in for the LLM; it echoes what the model
    # gets (settings and system prompt), so fields pydantic-ai does not hand to a model show up as dropped.
    if SAMPLING:
        from pydantic_ai.messages import ModelResponse, SystemPromptPart, TextPart, UserPromptPart
        from pydantic_ai.models.function import FunctionModel

        async def fake_model(messages, info):
            parts = [p for m in messages for p in getattr(m, "parts", [])]
            case = sample_case(" ".join(str(getattr(p, "content", "")) for p in parts if isinstance(p, UserPromptPart)))
            if case == "throw":
                raise RuntimeError("seams sampling boom")
            if case == "slow":
                await asyncio.sleep(3)
            handler_done("sampling", case)
            ms = info.model_settings or {}
            seen = {"maxTokens": ms.get("max_tokens"), "temperature": ms.get("temperature"), "stopSequences": ms.get("stop_sequences"), "systemPrompt": "".join(p.content for p in parts if isinstance(p, SystemPromptPart)) or None}
            return ModelResponse(parts=[TextPart(sample_echo({k: v for k, v in seen.items() if v is not None}))])

        roots_kw["sampling_model"] = FunctionModel(fake_model, model_name="seams-fake-model")
    # logging: log_handler (FastMCP-shaped) and log_level (logging/setLevel after initialize, legacy sessions only).
    if LOGGING:
        roots_kw["log_handler"] = log_callback
        if LOG_LEVEL:
            roots_kw["log_level"] = LOG_LEVEL
    if isinstance(server_cmd, dict):
        toolset = MCPToolset(server_cmd["url"], **hdr(), message_handler=subs.handler, **opt("read_timeout"), **({"elicitation_handler": elicit_fastmcp} if ELICIT else {}), **roots_kw)
    else:
        toolset = MCPToolset(StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env, keep_alive=True), message_handler=subs.handler, **opt("read_timeout"), **({"elicitation_handler": elicit_fastmcp} if ELICIT else {}), **roots_kw)
    await toolset.__aenter__()

    async def call(name, args):
        return await toolset.direct_call_tool(name, args)

    extras = {
        "prompts.list": toolset.list_prompts,
        "prompts.get": toolset.get_prompt,
        "resources.list": toolset.list_resources,
        "resources.templates": toolset.list_resource_templates,
        "resources.read": toolset.read_resource,
        # toolmeta: the MCP tools as listed (pydantic-ai keeps inputSchema as the tool's parameters_json_schema).
        "tools.list": lambda: raw_list(toolset.list_tools),
        # The toolset's own FastMCP client (MCPToolset.client) carries the session.
        **subs.extras(lambda: toolset.client.session),
    }
    if root_uris:
        extras["roots.set"] = lambda arg: (set_root_uris(arg), toolset.client.send_roots_list_changed())[1]
    if LOGGING:
        extras.update({"logging.events": lambda: asyncio.sleep(0), "logging.config": lambda: asyncio.sleep(0)})

    # completion: MCPToolset has none of its own; its FastMCP client (MCPToolset.client) has complete().
    async def complete(arg):
        return dump(await toolset.client.complete(*complete_args(arg)))

    extras["complete"] = complete
    return md.version("pydantic-ai-slim"), call, lambda: toolset.__aexit__(None, None, None), extras


async def open_openai_agents():
    from agents.mcp import MCPServerStdio, MCPServerStreamableHttp, MCPUtil
    from agents.run_context import RunContextWrapper
    from agents.tool_context import ToolContext

    subs = Subs()
    if isinstance(server_cmd, dict):
        server = MCPServerStreamableHttp({"url": server_cmd["url"], **hdr()}, name="lab", message_handler=subs.handler, **opt("client_session_timeout_seconds"))
    else:
        server = MCPServerStdio({"command": server_cmd[0], "args": server_cmd[1:], "env": env}, name="lab", message_handler=subs.handler, **opt("client_session_timeout_seconds"))
    await server.connect()
    tools = {t.name: t for t in await MCPUtil.get_function_tools(server, convert_schemas_to_strict=False, run_context=RunContextWrapper(None), agent=None)}
    LISTED.update(tools)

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
    # conformance: 2026-07-28 is opt-in in ADK (experimental flag, off by default).
    if MODERN:
        os.environ["ADK_ENABLE_MCP_MODERN_PROTOCOL"] = "1"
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
        params = StreamableHTTPConnectionParams(url=server_cmd["url"], **hdr(), **opt("sse_read_timeout"))
    else:
        # ADK uses this as the stdio session read timeout too (5 s by default).
        params = StdioConnectionParams(server_params=StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env), **opt("timeout"))
    # sampling: sampling_callback plus sampling_capabilities (declares sampling.tools).
    sampling_kw = {"sampling_callback": sample_callback, "sampling_capabilities": mcp_type("SamplingCapability").model_validate({"tools": {}})} if SAMPLING else {}
    toolset = McpToolset(connection_params=params, **({"elicitation_callback": elicit_callback} if ELICIT else {}), **sampling_kw)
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
    async def tools_list():
        # The FunctionDeclaration each McpTool hands the model.
        return [{"key": t.name, "def": describe_tool(t)} for t in await toolset.get_tools()]

    extras = {
        "resources.list": toolset.list_resources,
        "resources.read": lambda uri: toolset.read_resource(uri.removeprefix("lab://")),
        "tools.list": tools_list,
    }
    return md.version("google-adk"), call, close, extras


async def open_crewai():
    from crewai.mcp import MCPClient
    from crewai.mcp.transports.http import HTTPTransport
    from crewai.mcp.transports.stdio import StdioTransport

    if isinstance(server_cmd, dict):
        transport = HTTPTransport(url=server_cmd["url"], **hdr())
    else:
        transport = StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = MCPClient(transport, **opt("execution_timeout", int(TIMEOUT or 0)))
    await client.connect()

    async def call(name, args):
        result = await client.call_tool_result(name, args)
        return {"content": result.content, "isError": result.is_error}

    return md.version("crewai"), call, client.disconnect, {"prompts.list": client.list_prompts, "prompts.get": client.get_prompt, "tools.list": lambda: raw_list(client.list_tools)}


async def open_llamaindex():
    # BasicMCPClient opens a new MCP session for every call (a new server process on stdio).
    from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

    if isinstance(server_cmd, dict):
        client = BasicMCPClient(server_cmd["url"], **hdr(), **opt("timeout"), **({"sampling_callback": sample_callback} if SAMPLING else {}))
    else:
        client = BasicMCPClient(server_cmd[0], args=server_cmd[1:], env=env, **opt("timeout"), **({"sampling_callback": sample_callback} if SAMPLING else {}))
    tools = {t.metadata.name: t for t in await McpToolSpec(client=client).to_tool_list_async()}
    LISTED.update(tools)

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
        # resblob: a template's tool carries the template's name (lab://items/{id} -> "items").
        name = uri.removeprefix("lab://")
        tool = (await resource_tools()).get("items" if name.startswith("items/") else name)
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
        params = {"url": server_cmd["url"], "transport": "streamable-http", **hdr()}
    else:
        params = StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = MCPClient(params, structured_output=False, **opt("adapter_kwargs", {"client_session_timeout_seconds": TIMEOUT}))
    tools = {t.name: t for t in client.get_tools()}
    LISTED.update(tools)

    async def call(name, args):
        return {"text": str(await asyncio.to_thread(lambda: tools[name](**args)))}

    async def close():
        await asyncio.to_thread(client.disconnect)

    return md.version("smolagents"), call, close


async def open_agno():
    from agno.tools.mcp import MCPTools

    if isinstance(server_cmd, dict):
        # conformance: Agno negotiates 2026-07-28 only with protocol_mode="auto" (default "legacy").
        tools = MCPTools(url=server_cmd["url"], transport="streamable-http", **hdr(), **opt("timeout_seconds"), **({"protocol_mode": "auto"} if MODERN else {}), **({"elicitation_handler": elicit_fastmcp} if ELICIT else {}))
    else:
        tools = MCPTools(command=" ".join(server_cmd), env=env, **opt("timeout_seconds"), **({"elicitation_handler": elicit_fastmcp} if ELICIT else {}))
    await tools.connect()
    LISTED.update(tools.functions)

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

    # sampling: a Kernel with a fake chat service (echoes the settings and system prompt it gets) and
    # sampling_auto_approve (SK denies sampling without a consent callback). SK always declares sampling.
    sk_kw = {}
    if SAMPLING:
        from semantic_kernel import Kernel
        from semantic_kernel.connectors.ai.chat_completion_client_base import ChatCompletionClientBase
        from semantic_kernel.connectors.ai.open_ai import OpenAIChatPromptExecutionSettings
        from semantic_kernel.contents import AuthorRole, ChatMessageContent

        class FakeChat(ChatCompletionClientBase):
            def get_prompt_execution_settings_class(self):
                return OpenAIChatPromptExecutionSettings

            async def _inner_get_chat_message_contents(self, chat_history, settings):
                case = sample_case(" ".join(str(m.content) for m in chat_history.messages))
                if case == "throw":
                    raise RuntimeError("seams sampling boom")
                if case == "slow":
                    await asyncio.sleep(3)
                handler_done("sampling", case)
                system = next((str(m.content) for m in chat_history.messages if m.role == AuthorRole.SYSTEM), None)
                seen = {"maxTokens": getattr(settings, "max_completion_tokens", None) or getattr(settings, "max_tokens", None), "temperature": getattr(settings, "temperature", None), "stopSequences": getattr(settings, "stop", None), "systemPrompt": system}
                return [ChatMessageContent(role=AuthorRole.ASSISTANT, content=sample_echo({k: v for k, v in seen.items() if v is not None}))]

        kernel = Kernel()
        kernel.add_service(FakeChat(ai_model_id="seams-fake-model", service_id="default"))
        sk_kw = {"kernel": kernel, "sampling_auto_approve": True}
    # logging: the documented hook is overriding logging_callback in a subclass; SK sends logging/setLevel at connect
    # whenever its module logger has a level (SEAMS_LOG_LEVEL sets it).
    stdio_cls, http_cls = MCPStdioPlugin, MCPStreamableHttpPlugin
    if LOGGING:
        import logging as pylogging

        class Logged:
            async def logging_callback(self, params):
                await log_callback(params)

        stdio_cls, http_cls = type("LabStdio", (Logged, MCPStdioPlugin), {}), type("LabHttp", (Logged, MCPStreamableHttpPlugin), {})
        if LOG_LEVEL:
            pylogging.getLogger("semantic_kernel.connectors.mcp").setLevel({"warning": pylogging.WARNING, "error": pylogging.ERROR}.get(LOG_LEVEL, pylogging.INFO))
    if isinstance(server_cmd, dict):
        plugin = http_cls(name="lab", url=server_cmd["url"], **hdr(), **opt("request_timeout", int(TIMEOUT or 0)), **sk_kw)
    else:
        plugin = stdio_cls(name="lab", command=server_cmd[0], args=server_cmd[1:], env=env, **opt("request_timeout", int(TIMEOUT or 0)), **sk_kw)
    await plugin.connect()

    async def call(name, args):
        contents = await plugin.call_tool(name, **args)
        return {"text": "\n".join(str(c) for c in contents)}

    # load_prompts (on by default) registers each listed prompt as a kernel function of the plugin.
    from semantic_kernel.functions import KernelPlugin

    def functions():
        return KernelPlugin.from_object("lab", plugin).functions

    async def get(name, args=None):
        # The function load_prompts set on the plugin (KernelPlugin.from_object fails on a server whose tools have nullable fields).
        fn = getattr(plugin, name, None)
        if not getattr(fn, "__kernel_function__", False):
            raise KeyError(f"no kernel function for prompt {name}")
        messages = await fn(**(args or {}))
        return {"text": "\n".join(str(m) for m in messages), "messages": messages}

    async def tools_list():
        # The kernel functions SK builds for the model (KernelPlugin.from_object raises if any tool's schema breaks it).
        fns = functions()
        return [{"key": n, "def": jsonable(f.metadata)} for n, f in fns.items()]

    extras = {"prompts.list": lambda: asyncio.sleep(0, list(functions())), "prompts.get": get, "tools.list": tools_list}
    if LOGGING:
        extras.update({"logging.events": lambda: asyncio.sleep(0), "logging.config": lambda: asyncio.sleep(0)})
    return md.version("semantic-kernel"), call, plugin.close, extras


async def open_haystack():
    from haystack_integrations.tools.mcp import MCPToolset, StdioServerInfo, StreamableHttpServerInfo

    if isinstance(server_cmd, dict):
        info = StreamableHttpServerInfo(url=server_cmd["url"], **hdr())
    else:
        info = StdioServerInfo(command=server_cmd[0], args=server_cmd[1:], env=env)
    toolset = await asyncio.to_thread(lambda: MCPToolset(info, eager_connect=True, **opt("invocation_timeout")))
    tools = {t.name: t for t in toolset}
    LISTED.update(tools)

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
        server = MCPServer(url=server_cmd["url"], transport="http", **hdr(), **opt("timeout", (TIMEOUT or 0) * 1000))
    else:
        # The value goes as is to fastmcp's MCPConfig, where "timeout" is in milliseconds.
        server = MCPServer(command=server_cmd[0], args=server_cmd[1:], env=env, **opt("timeout", (TIMEOUT or 0) * 1000))
    client = await asyncio.to_thread(create_mcp_tools, {"lab": server})
    tools = {t.name: t for t in client.tools}
    LISTED.update(tools)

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
        client = MCPClient(url=server_cmd["url"], **hdr(), auto_reconnect=os.environ.get("SEAMS_STRANDS_RECONNECT") == "1", **({"elicitation_callback": elicit_callback} if ELICIT else {}))
    else:
        params = StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env)
        client = MCPClient(lambda: stdio_client(params), **({"elicitation_callback": elicit_callback} if ELICIT else {}))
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
        "prompts.get": lambda name, args=None: asyncio.to_thread(client.get_prompt_sync, name, args or {}),
        "resources.list": lambda: asyncio.to_thread(client.list_resources_sync),
        "resources.templates": lambda: asyncio.to_thread(client.list_resource_templates_sync),
        "resources.read": lambda uri: asyncio.to_thread(client.read_resource_sync, uri),
        # The MCPAgentTool specs the agent hands the model.
        "tools.list": lambda: asyncio.to_thread(lambda: [{"key": t.mcp_tool.name, "def": describe_tool(t)} for t in client.list_tools_sync()]),
    }
    return md.version("strands-agents"), call, lambda: asyncio.to_thread(client.stop, None, None, None), extras


async def open_camel():
    from camel.utils.mcp_client import create_mcp_client

    if isinstance(server_cmd, dict):
        config = {"url": server_cmd["url"], **hdr()}
    else:
        config = {"command": server_cmd[0], "args": server_cmd[1:], "env": env}
    client = create_mcp_client(config, **opt("timeout"))
    await client.__aenter__()
    tools = {t.get_function_name(): t for t in client.get_tools()}
    LISTED.update(tools)

    async def call(name, args):
        # ChatAgent._aexecute_tool runs tool.func.async_call; the string is what the model sees.
        return {"text": str(await tools[name].func.async_call(**args))}

    return md.version("camel-ai"), call, lambda: client.__aexit__(None, None, None)


async def open_langchain_py():
    # langchain.mcp (langchain 1.x, beta): MCPAdapter over FastMCP; what create_agent runs for a tool call.
    import warnings

    warnings.filterwarnings("ignore")
    from fastmcp import Client
    from fastmcp.client.transports import StdioTransport, StreamableHttpTransport
    from langchain.mcp import MCPAdapter

    target = (StreamableHttpTransport(server_cmd["url"], headers=HEADERS) if HEADERS else server_cmd["url"]) if isinstance(server_cmd, dict) else StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env, keep_alive=True)
    # elicit2: a FastMCP Client with its own elicitation_handler, which MCPAdapter honors (SEAMS_ELICIT_LC=legacy);
    # by default the adapter answers with a LangGraph interrupt, driven in call() below.
    own = ELICIT and os.environ.get("SEAMS_ELICIT_LC") == "legacy"
    # roots: a FastMCP Client with roots= (a RootsHandler), which MCPAdapter accepts in place of a target.
    # sampling: a FastMCP Client with sampling_handler (langchain.mcp has no sampling option of its own).
    # logging: a FastMCP Client with log_handler; its set_logging_level and complete() through adapter.client.
    fc = Client(target, **opt("timeout"), **({"elicitation_handler": elicit_fastmcp} if own else {}), **({"roots": lambda ctx: list(root_uris)} if root_uris else {}), **({"sampling_handler": sample_fastmcp} if SAMPLING else {}), **({"log_handler": log_callback} if LOGGING else {})) if TIMEOUT or own or root_uris or SAMPLING or LOGGING else None
    adapter = MCPAdapter(fc or target)
    await adapter.__aenter__()
    tools = {t.name: t for t in await adapter.list_tools()}
    LISTED.update(tools)
    graph = None
    if ELICIT and not own:
        # Interrupt path: a one-node graph (ToolNode) with a checkpointer, resumed with {"responses": {key: answer}}.
        from langchain_core.messages import AIMessage
        from langgraph.checkpoint.memory import InMemorySaver
        from langgraph.graph import END, START, MessagesState, StateGraph
        from langgraph.prebuilt import ToolNode
        from langgraph.types import Command

        graph = StateGraph(MessagesState).add_node("tools", ToolNode(list(tools.values()))).add_edge(START, "tools").add_edge("tools", END).compile(checkpointer=InMemorySaver())
        threads = iter(range(1, 10**9))

    async def call(name, args):
        if graph is not None:
            n = next(threads)
            config = {"configurable": {"thread_id": f"t{n}"}}
            out = await graph.ainvoke({"messages": [AIMessage(content="", tool_calls=[{"id": f"tc-{n}", "name": name, "args": args}])]}, config)
            for _ in range(10):
                pending = out.get("__interrupt__") or []
                if not pending:
                    break
                resume = {}
                for intr in pending:
                    answers = {}
                    for req in intr.value["requests"]:
                        action, content = await elicit_answer(req["message"], req["mode"])
                        answers[req["key"]] = {"action": action, **({"content": content} if content is not None else {})}
                    resume[intr.id] = {"responses": answers}
                out = await graph.ainvoke(Command(resume=resume if len(resume) > 1 else next(iter(resume.values()))), config)
            msg = out["messages"][-1]
            return {"status": getattr(msg, "status", None), "content": msg.content}
        msg = await tools[name].ainvoke({"type": "tool_call", "id": f"tc-{name}", "name": name, "args": args})
        # ToolMessage: content goes to the model, artifact (structuredContent) stays with the app.
        return {"status": msg.status, "content": msg.content, "artifact": msg.artifact}

    # MCPAdapter clones the client it is given; adapter.client is the connected one.
    extras = {"roots.set": lambda arg: (set_root_uris(arg), adapter.client.send_roots_list_changed())[1]} if root_uris else {}
    if LOGGING:
        extras.update({"logging.events": lambda: asyncio.sleep(0), "logging.setLevel": lambda level: adapter.client.set_logging_level(level)})

    async def complete(arg):
        return dump(await adapter.client.complete(*complete_args(arg)))

    extras["complete"] = complete
    return md.version("langchain"), call, lambda: adapter.__aexit__(None, None, None), extras


async def open_mcp_use():
    # mcp-use: MCPClient + LangChainAdapter, the tools MCPAgent hands to the model.
    os.environ["MCP_USE_ANONYMIZED_TELEMETRY"] = "false"
    from mcp_use import MCPClient
    from mcp_use.agents.adapters import LangChainAdapter

    lab = {"url": server_cmd["url"], **hdr()} if isinstance(server_cmd, dict) else {"command": server_cmd[0], "args": server_cmd[1:], "env": env}
    subs = Subs()
    # roots: MCPClient(roots=[Root]); connector.set_roots changes them and sends roots/list_changed.
    client = MCPClient.from_dict({"mcpServers": {"lab": lab}}, message_handler=subs.handler, **({"elicitation_callback": elicit_callback} if ELICIT else {}), **({"roots": mcp_roots()} if root_uris else {}), **({"sampling_callback": sample_callback} if SAMPLING else {}), **({"logging_callback": log_callback} if LOGGING else {}))
    tools = {t.name: t for t in await LangChainAdapter().create_tools(client)}
    LISTED.update(tools)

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
        "prompts.get": lambda name, args=None: use("prompts", name, args or {}),
        "resources.list": lambda: as_tools("resources"),
        "resources.read": lambda uri: use("resources", uri.removeprefix("lab://"), {"uri": uri}),
        # MCPClient takes a message_handler; the session's connector holds the ClientSession.
        **subs.extras(lambda: client.get_session("lab").connector.client_session),
    }
    if root_uris:
        extras["roots.set"] = lambda arg: (set_root_uris(arg), client.get_session("lab").connector.set_roots(mcp_roots()))[1]
    if LOGGING:
        extras["logging.events"] = lambda: asyncio.sleep(0)
    return md.version("mcp-use"), call, client.close_all_sessions, extras


async def open_agentscope():
    # AgentScope 2.x: one MCPClient, stateful for stdio (required) and here for HTTP too; MCPTool is what the agent's Toolkit runs.
    from agentscope.mcp import HttpMCPConfig, MCPClient, StdioMCPConfig
    from agentscope.message import ToolResultState

    if isinstance(server_cmd, dict):
        config = HttpMCPConfig(url=server_cmd["url"], **hdr())
    else:
        config = StdioMCPConfig(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = MCPClient(name="lab", is_stateful=True, mcp_config=config, **opt("execution_timeout"))
    await client.connect()
    tools = {t._tool.name: t for t in await client.list_tools()}
    LISTED.update(tools)

    async def call(name, args):
        chunk = await tools[name](**args)
        content = [b.model_dump(mode="json") for b in chunk.content]
        return {"status": "error", "content": content} if chunk.state == ToolResultState.ERROR else {"content": content}

    return md.version("agentscope"), call, client.close


# dupname scenario: two stdio servers that both expose "search" ("from A" / "from B") plus only_a / only_b, wired the
# way each framework documents multi-server setups, default options. server_cmd is {"dup": {"a": [...], "b": [...]}}.
# Each dup_<name>(rep) fills rep: version, names (what the model is offered, in order), and returns call(name), the
# framework's own dispatch for a model tool call with that name.
DUP = server_cmd.get("dup") if isinstance(server_cmd, dict) else None


async def open_praisonai():
    # PraisonAI's MCP is synchronous (its own runner thread); it gives the agent plain callables from get_tools().
    # Its stdio env is a safe baseline plus explicit env, so the scenario's SEAMS_* switches are passed explicitly.
    from praisonaiagents.mcp import MCP

    if isinstance(server_cmd, dict):
        mcp = await asyncio.to_thread(lambda: MCP(server_cmd["url"], **({"timeout": TIMEOUT} if TIMEOUT else {})))
    else:
        own = {k: v for k, v in env.items() if k.startswith("SEAMS_")}
        mcp = await asyncio.to_thread(lambda: MCP(command=server_cmd[0], args=server_cmd[1:], env=own, **({"timeout": TIMEOUT} if TIMEOUT else {})))
    tools = {getattr(t, "__name__", str(t)): t for t in mcp.get_tools()}
    LISTED.update(tools)

    async def call(name, args):
        return {"text": str(await asyncio.to_thread(lambda: tools[name](**args)))}

    async def close():
        await asyncio.to_thread(mcp.shutdown)

    return md.version("praisonaiagents"), call, close


async def open_dspy():
    # dspy bridges tools only: the app owns the MCP session (mcp v2 Client) and wraps each tool with Tool.from_mcp_tool.
    import dspy
    from mcp import Client, StdioServerParameters

    target = server_cmd["url"] if isinstance(server_cmd, dict) else StdioServerParameters(command=server_cmd[0], args=server_cmd[1:], env=env)
    client = Client(target, read_timeout_seconds=TIMEOUT)
    await client.__aenter__()
    listed = await client.list_tools()
    tools = {}
    for t in listed.tools:
        try:
            tools[t.name] = dspy.Tool.from_mcp_tool(client, t)
        except TypeError:  # type unions ("type": [..]) crash the bridge on dspy 3.5.0 (stanfordnlp/dspy PR #10426); skip that tool
            pass
    LISTED.update(tools)

    async def call(name, args):
        try:
            return {"text": str(await tools[name].acall(**args))}
        except RuntimeError as e:
            if str(e).startswith("Failed to call a MCP tool"):
                return {"status": "error", "text": str(e)}
            raise

    async def close():
        await client.__aexit__(None, None, None)

    return md.version("dspy"), call, close


async def open_agent_framework():
    """Microsoft Agent Framework (agent-framework-core). Calls go through _auto_invoke_function, the step the agent's
    function-invocation loop runs per tool call (default config: include_detailed_errors=False), so the value is the
    function_result the chat client gets. No elicitation or roots API (the framework-owned Client has no handlers);
    sampling is the deprecated client=/sampling_approval_callback pair with a fake chat client."""
    from agent_framework import ChatResponse, Content, MCPStdioTool, MCPStreamableHTTPTool, Message
    from agent_framework._mcp import _is_mcp_prompt_function
    from agent_framework._tools import _auto_invoke_function, normalize_function_invocation_configuration

    kw = {"name": "lab", **opt("request_timeout", TIMEOUT and max(1, int(TIMEOUT)))}
    if SAMPLING:

        class FakeChat:
            async def get_response(self, messages, options=None, **_):
                o = options or {}
                case = sample_case(" ".join(m.text or "" for m in messages))
                if case == "throw":
                    raise RuntimeError("seams sampling boom")
                if case == "slow":
                    await asyncio.sleep(3)
                handler_done("sampling", case)
                seen = {"maxTokens": o.get("max_tokens"), "temperature": o.get("temperature"), "stopSequences": o.get("stop"), "systemPrompt": o.get("instructions")}
                return ChatResponse(messages=[Message("assistant", [sample_echo({k: v for k, v in seen.items() if v is not None})])], model="seams-fake-model")

        kw.update(client=FakeChat(), sampling_approval_callback=lambda params: True)
    if isinstance(server_cmd, dict):
        tool = MCPStreamableHTTPTool(url=server_cmd["url"], **hdr("static_headers"), **kw)
    else:
        tool = MCPStdioTool(command=server_cmd[0], args=server_cmd[1:], env=env, **kw)
    await tool.__aenter__()
    # SEAMS_MAF_DETAILED=1: include_detailed_errors, to read the exception behind "Error: Function failed." while debugging.
    config = normalize_function_invocation_configuration({"include_detailed_errors": True} if os.environ.get("SEAMS_MAF_DETAILED") else None)
    n = 0

    async def call(name, args):
        nonlocal n
        n += 1
        tool_map = {f.name: f for f in tool.functions}  # re-read: a list_changed reload replaces the functions
        res = await _auto_invoke_function(Content.from_function_call(call_id=f"c{n}", name=name, arguments=args), config=config, tool_map=tool_map)
        if res.exception is not None:
            return {"status": "error", "text": res.result}
        # result is the text; items carry every content block (images, links) that chat clients send on.
        return [c.to_dict() for c in res.items] if res.items else res.result

    async def prompt_get(name, args=None):
        return await tool.get_prompt(name, **(args or {}))

    extras = {
        # load_prompts (default on) turns each prompt into a function the model sees; get_prompt is the public call.
        "prompts.list": lambda: asyncio.sleep(0, [f.name for f in tool.functions if _is_mcp_prompt_function(f)]),
        "prompts.get": prompt_get,
        "tools.list": lambda: asyncio.sleep(0, [{"key": f.name, "def": jsonable(f.to_json_schema_spec())} for f in tool.functions]),
    }
    return md.version("agent-framework-core"), call, tool.close, extras


async def dup_agent_framework(rep):
    from agent_framework import Content, MCPStdioTool
    from agent_framework._tools import _auto_invoke_function, normalize_function_invocation_configuration

    rep["version"] = md.version("agent-framework-core")
    tools = [MCPStdioTool(name=k, command=c[0], args=c[1:], env=env) for k, c in DUP.items()]
    for t in tools:
        await t.__aenter__()
    # What Agent(tools=[a, b]) does per run (_agents.py, _prepare_run_context): merge each MCP tool's functions.
    from agent_framework._tools import _append_unique_tools

    funcs = []
    for t in tools:
        _append_unique_tools(funcs, t.functions, duplicate_error_message="Tool names must be unique. Consider setting `tool_name_prefix` on the MCPTool.")
    rep["names"] = [f.name for f in funcs]
    tool_map = {f.name: f for f in funcs}

    async def call(name):
        res = await _auto_invoke_function(Content.from_function_call(call_id="c1", name=name, arguments={}), config=normalize_function_invocation_configuration(None), tool_map=tool_map)
        return " ".join(c.text or "" for c in res.result) if isinstance(res.result, list) else str(res.result)

    return call


def text_of(v):
    for attr in ("content", "text", "raw_output"):
        if hasattr(v, attr):
            v = getattr(v, attr)
            break
    return str(v)


async def dup_pydantic_ai(rep):
    from fastmcp.client.transports import StdioTransport
    from pydantic_ai import Agent
    from pydantic_ai.mcp import MCPToolset
    from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart
    from pydantic_ai.models.function import FunctionModel

    rep["version"] = md.version("pydantic-ai-slim")
    ts = [MCPToolset(StdioTransport(command=c[0], args=c[1:], env=env)) for c in DUP.values()]
    want = []

    def model(messages, info):
        rep.setdefault("names", [t.name for t in info.function_tools])
        if want:
            return ModelResponse(parts=[ToolCallPart(want.pop(), {})])
        ret = [p for m in messages for p in getattr(m, "parts", []) if isinstance(p, ToolReturnPart)]
        return ModelResponse(parts=[TextPart(str(ret[-1].content) if ret else "none")])

    agent = Agent(FunctionModel(model), toolsets=ts)

    async def call(name):
        want.append(name)
        return (await agent.run("go")).output

    await agent.run("list")  # the model's first request shows the tool list (or the toolset raises)
    return call


async def dup_openai_agents(rep):
    from agents import Agent
    from agents.mcp import MCPServerStdio
    from agents.run_context import RunContextWrapper
    from agents.tool_context import ToolContext

    rep["version"] = md.version("openai-agents")
    servers = [MCPServerStdio({"command": c[0], "args": c[1:], "env": env}, name=k) for k, c in DUP.items()]
    for s in servers:
        await s.connect()
    tools = await Agent(name="lab", mcp_servers=servers).get_all_tools(RunContextWrapper(None))
    rep["names"] = [t.name for t in tools]

    async def call(name):
        t = next(t for t in tools if t.name == name)
        return await t.on_invoke_tool(ToolContext(context=None, tool_name=name, tool_call_id="c1", tool_arguments="{}"), "{}")

    return call


async def dup_adk(rep):
    from google.adk.agents import LlmAgent
    from google.adk.models.base_llm import BaseLlm
    from google.adk.models.llm_response import LlmResponse
    from google.adk.runners import InMemoryRunner
    from google.adk.tools.mcp_tool import McpToolset, StdioConnectionParams
    from google.genai import types
    from mcp import StdioServerParameters

    rep["version"] = md.version("google-adk")
    want, got = [], []

    class Scripted(BaseLlm):
        model: str = "scripted"

        async def generate_content_async(self, llm_request, stream=False):
            rep.setdefault("names", [fd.name for t in (llm_request.config.tools or []) for fd in (t.function_declarations or [])])
            rep.setdefault("dispatch_keys", list(llm_request.tools_dict))
            for part in llm_request.contents[-1].parts or []:
                if part.function_response:
                    got.append(part.function_response.response)
            if want:
                yield LlmResponse(content=types.Content(role="model", parts=[types.Part(function_call=types.FunctionCall(id="c1", name=want.pop(), args={}))]))
            else:
                yield LlmResponse(content=types.Content(role="model", parts=[types.Part(text="done")]))

    ts = [McpToolset(connection_params=StdioConnectionParams(server_params=StdioServerParameters(command=c[0], args=c[1:], env=env))) for c in DUP.values()]
    runner = InMemoryRunner(agent=LlmAgent(name="lab", model=Scripted(), tools=ts), app_name="seams")

    async def run(text):
        session = await runner.session_service.create_session(app_name="seams", user_id="u")
        async for _ in runner.run_async(user_id="u", session_id=session.id, new_message=types.Content(role="user", parts=[types.Part(text=text)])):
            pass

    async def call(name):
        want.append(name)
        got.clear()
        await run("go")
        return got[-1] if got else None

    await run("list")
    return call


async def dup_crewai(rep):
    from crewai import Agent
    from crewai.mcp import MCPServerStdio
    from crewai.utilities.agent_utils import convert_tools_to_openai_schema

    rep["version"] = md.version("crewai")
    # SEAMS_DUP_SAME_CMD=1: the same command and args for both servers, only env differs (two accounts of one server).
    if os.environ.get("SEAMS_DUP_SAME_CMD") == "1":
        servers = [MCPServerStdio(command=c[2], args=[c[3], os.path.relpath(c[4])], env={**env, "SEAMS_DUP": k}) for k, c in DUP.items()]
    else:
        servers = [MCPServerStdio(command=c[0], args=c[1:], env=env) for c in DUP.values()]
    agent = Agent(role="r", goal="g", backstory="b", llm="gpt-4o", mcps=servers)
    tools = agent.get_mcp_tools(agent.mcps)
    rep["listed_by_client"] = [t.name for t in tools]
    # The function-calling schema the LLM gets, and the name -> tool map its calls go through.
    schemas, functions, _ = convert_tools_to_openai_schema(tools)
    rep["names"] = [s["function"]["name"] for s in schemas]
    rep["descriptions"] = [s["function"]["description"][:80] for s in schemas]
    # Long names are cut to 64 chars plus a hash, which can drop the tool name: pick the search tools by MCP name.
    rep["search_names"] = [s["function"]["name"] for s, t in zip(schemas, tools) if t.name.endswith("search")]

    async def call(name):
        return await asyncio.to_thread(functions[name])

    return call


async def dup_llamaindex(rep):
    from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

    rep["version"] = md.version("llama-index-tools-mcp")
    tools = []
    for c in DUP.values():
        tools += await McpToolSpec(client=BasicMCPClient(c[0], args=c[1:], env=env)).to_tool_list_async()
    rep["names"] = [t.metadata.name for t in tools]
    # What BaseWorkflowAgent.call_tool does with the agent's tools.
    tools_by_name = {tool.metadata.name: tool for tool in tools}

    async def call(name):
        return (await tools_by_name[name].acall()).content

    return call


async def dup_smolagents(rep):
    from mcp import StdioServerParameters
    from smolagents import MCPClient, ToolCallingAgent
    from smolagents.models import Model

    rep["version"] = md.version("smolagents")
    client = MCPClient([StdioServerParameters(command=c[0], args=c[1:], env=env) for c in DUP.values()], structured_output=False)
    tools = client.get_tools()
    rep["listed_by_client"] = [t.name for t in tools]
    agent = ToolCallingAgent(tools=tools, model=Model(model_id="x"))
    rep["names"] = [n for n in agent.tools if n != "final_answer"]

    async def call(name):
        return await asyncio.to_thread(agent.tools[name])

    return call


async def dup_agno(rep):
    from agno.agent import Agent
    from agno.agent._tools import parse_tools
    from agno.models.openai import OpenAIChat
    from agno.tools.mcp import MCPTools

    rep["version"] = md.version("agno")
    kits = [MCPTools(command=" ".join(c), env=env) for c in DUP.values()]
    for k in kits:
        await k.connect()
    model = OpenAIChat(id="x", api_key="x")
    agent = Agent(model=model, tools=kits)
    # What the agent hands the model (agno.agent._tools.parse_tools, as Agent.arun does).
    fns = parse_tools(agent, kits, model, async_mode=True)
    rep["names"] = [getattr(f, "name", None) for f in fns]
    by_name = {f.name: f for f in fns}

    async def call(name):
        r = await by_name[name].entrypoint()
        return text_of(r)

    return call


async def dup_semantic_kernel(rep):
    from semantic_kernel import Kernel
    from semantic_kernel.connectors.mcp import MCPStdioPlugin

    rep["version"] = md.version("semantic-kernel")
    kernel = Kernel()
    for k, c in DUP.items():
        p = MCPStdioPlugin(name=k, command=c[0], args=c[1:], env=env)
        await p.connect()
        kernel.add_plugin(p)
    rep["names"] = [f.fully_qualified_name for f in kernel.get_full_list_of_function_metadata()]

    async def call(name):
        plugin, fn = name.split("-", 1)
        return str(await kernel.invoke(plugin_name=plugin, function_name=fn))

    return call


async def dup_haystack(rep):
    from haystack.components.agents.tool_calling import _validate_and_prepare_tools
    from haystack_integrations.tools.mcp import MCPToolset, StdioServerInfo

    rep["version"] = md.version("mcp-haystack")
    sets = [await asyncio.to_thread(lambda c=c: MCPToolset(StdioServerInfo(command=c[0], args=c[1:], env=env), eager_connect=True)) for c in DUP.values()]
    rep["listed_by_client"] = [t.name for s in sets for t in s]
    # What Agent(tools=[...]) checks each step and what its tool calling indexes by name.
    tools = _validate_and_prepare_tools(sets)
    rep["names"] = list(tools)

    async def call(name):
        return str(await asyncio.to_thread(tools[name].invoke))

    return call


async def dup_openhands(rep):
    os.environ.setdefault("OPENHANDS_SUPPRESS_BANNER", "1")
    from openhands.sdk.mcp import MCPServer, create_mcp_tools
    from openhands.sdk.mcp.tool import MCPToolAction

    rep["version"] = md.version("openhands-sdk")
    client = await asyncio.to_thread(create_mcp_tools, {k: MCPServer(command=c[0], args=c[1:], env=env) for k, c in DUP.items()})
    tools = list(client.tools)
    rep["names"] = [t.name for t in tools]
    by_name = {t.name: t for t in tools}

    async def call(name):
        obs = await asyncio.to_thread(lambda: by_name[name](MCPToolAction(data={})))
        return "\n".join(c.text for c in obs.to_llm_content if getattr(c, "text", None))

    return call


async def dup_strands(rep):
    from mcp import StdioServerParameters, stdio_client
    from strands import Agent
    from strands.tools.mcp import MCPClient

    rep["version"] = md.version("strands-agents")
    clients = [MCPClient(lambda c=c: stdio_client(StdioServerParameters(command=c[0], args=c[1:], env=env))) for c in DUP.values()]
    agent = Agent(tools=clients)  # default model object; never called
    rep["names"] = [s["name"] for s in agent.tool_registry.get_all_tool_specs()]

    async def call(name):
        r = await asyncio.to_thread(lambda: agent.tool.__getattr__(name)(record_direct_tool_call=False))
        return "\n".join(c.get("text", "") for c in r.get("content", []))

    return call


async def dup_camel(rep):
    from camel.agents import ChatAgent
    from camel.toolkits import MCPToolkit

    rep["version"] = md.version("camel-ai")
    toolkit = MCPToolkit(config_dict={"mcpServers": {k: {"command": c[0], "args": c[1:], "env": env} for k, c in DUP.items()}})
    await toolkit.connect()
    tools = toolkit.get_tools()
    rep["listed_by_client"] = [t.get_function_name() for t in tools]
    from camel.models import ModelFactory
    from camel.types import ModelPlatformType

    agent = ChatAgent(model=ModelFactory.create(model_platform=ModelPlatformType.OPENAI_COMPATIBLE_MODEL, model_type="x", api_key="x", url="http://127.0.0.1:9"), tools=tools)
    rep["names"] = [s["function"]["name"] for s in agent._get_full_tool_schemas()]

    async def call(name):
        return str(await agent._internal_tools[name].func.async_call())

    return call


async def dup_langchain_py(rep):
    import warnings

    warnings.filterwarnings("ignore")
    from langchain.mcp import MCPAdapter

    rep["version"] = md.version("langchain")
    adapter = MCPAdapter({"mcpServers": {k: {"command": c[0], "args": c[1:], "env": env} for k, c in DUP.items()}})
    await adapter.__aenter__()
    tools = await adapter.list_tools()
    rep["names"] = [t.name for t in tools]
    by_name = {t.name: t for t in tools}  # ToolNode's tools_by_name

    async def call(name):
        return (await by_name[name].ainvoke({"type": "tool_call", "id": "c1", "name": name, "args": {}})).content

    return call


async def dup_mcp_use(rep):
    # MCPAgent end to end with a scripted chat model: bind_tools shows what the model gets (create_agent builds that
    # list from ToolNode.tools_by_name); the model calls the tool, then answers with the tool result it got back.
    os.environ["MCP_USE_ANONYMIZED_TELEMETRY"] = "false"
    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage, ToolMessage
    from langchain_core.outputs import ChatGeneration, ChatResult
    from mcp_use import MCPAgent, MCPClient

    rep["version"] = md.version("mcp-use")
    want = []

    class Scripted(BaseChatModel):
        @property
        def _llm_type(self):
            return "scripted"

        def bind_tools(self, tools, **kw):
            rep["names"] = [getattr(t, "name", None) for t in tools]
            return self

        def _generate(self, messages, stop=None, run_manager=None, **kw):
            if want:
                msg = AIMessage(content="", tool_calls=[{"id": "c1", "name": want.pop(), "args": {}}])
            else:
                msg = AIMessage(content=next((str(m.content) for m in reversed(messages) if isinstance(m, ToolMessage)), "none"))
            return ChatResult(generations=[ChatGeneration(message=msg)])

    client = MCPClient.from_dict({"mcpServers": {k: {"command": c[0], "args": c[1:], "env": env} for k, c in DUP.items()}})
    agent = MCPAgent(llm=Scripted(), client=client, memory_enabled=False)
    await agent.initialize()
    rep["listed_by_agent"] = [t.name for t in agent._tools]
    await agent.run("list", max_steps=1)  # the model is bound to its tools on the first run

    async def call(name):
        want.append(name)
        return await agent.run("go", max_steps=3)

    return call


async def dup_agentscope(rep):
    from agentscope.mcp import MCPClient, StdioMCPConfig
    from agentscope.tool import Toolkit

    rep["version"] = md.version("agentscope")
    clients = [MCPClient(name=k, is_stateful=True, mcp_config=StdioMCPConfig(command=c[0], args=c[1:], env=env)) for k, c in DUP.items()]
    for c in clients:
        await c.connect()
    toolkit = Toolkit(mcps=clients)
    rep["names"] = [s["function"]["name"] for s in await toolkit.get_tool_schemas()]

    async def call(name):
        t = await toolkit.get_tool(name)
        chunk = await t(**{})
        return [b.model_dump(mode="json").get("text") for b in chunk.content]

    return call


async def run_dup():
    import logging
    import warnings

    rep = {"warnings": []}

    class Keep(logging.Handler):
        def emit(self, record):
            if record.levelno >= logging.WARNING:
                rep["warnings"].append(f"{record.name}: {record.getMessage()}"[:300])

    keep = Keep()
    logging.getLogger().addHandler(keep)
    for name in list(logging.Logger.manager.loggerDict) + ["agno", "agentscope", "smolagents", "camel", "crewai", "strands", "google_adk"]:
        logging.getLogger(name).addHandler(keep)
    warnings.showwarning = lambda m, c, *a, **k: rep["warnings"].append(f"{c.__name__}: {m}"[:300])
    try:
        call = await globals()["dup_" + client_name.replace("-", "_")](rep)
        rep["calls"] = {}
        for n in dict.fromkeys(rep.get("search_names") or [x for x in rep.get("names", []) if x and "search" in x]):
            try:
                rep["calls"][n] = text_of(await asyncio.wait_for(call(n), 30))[:300]
            except BaseException as e:
                rep["calls"][n] = f"raised {type(e).__name__}: {e}"[:300]
    except BaseException as e:
        rep["error"] = f"{type(e).__name__}: {e}"[:600]
    out({"ready": True, "version": rep.get("version", "unknown"), "extras": ["dup"]})
    out({"dup": rep})
    os._exit(0)  # leave the servers to die with the pipes; some clients hang on close


async def main():
    if DUP:
        return await run_dup()
    version, call, close, *more = await {"agentscope": open_agentscope, "langchain-py": open_langchain_py, "mcp-use": open_mcp_use,"pydantic-ai": open_pydantic_ai, "openai-agents": open_openai_agents, "adk": open_adk, "crewai": open_crewai, "llamaindex": open_llamaindex, "smolagents": open_smolagents, "agno": open_agno, "semantic-kernel": open_semantic_kernel, "haystack": open_haystack, "openhands": open_openhands, "strands": open_strands, "camel": open_camel, "agent-framework": open_agent_framework, "dspy": open_dspy, "praisonai": open_praisonai}[client_name]()
    extras = more[0] if more else {}
    if LISTED and "tools.list" not in extras:
        extras["tools.list"] = lambda: list_tools(LISTED)
    out({"ready": True, "version": version, "extras": list(extras)})
    tasks = {}

    async def run(req_id, name, args, method=None):
        try:
            # promptget: prompts.get arg may be JSON {name, arguments}.
            params = (lambda d: [d["name"], d.get("arguments")])(json.loads(name)) if method == "prompts.get" and name and name.startswith("{") else [name] if name else []
            value = await (extras[method](*params) if method else call(name, args))
            out({"id": req_id, "ok": jsonable(value) if method in ("resources.read", "prompts.get", "tools.list") else value})
        except asyncio.CancelledError:
            out({"id": req_id, "error": "cancelled", "kind": "CancelledError"})
        except BaseException as e:  # report everything the framework raises, including ExceptionGroup
            out({"id": req_id, "error": str(e) or type(e).__name__, "kind": type(e).__name__})

    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=64 * 1024 * 1024)  # promptget sends a 64 KB argument; the default limit is 64 KiB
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
