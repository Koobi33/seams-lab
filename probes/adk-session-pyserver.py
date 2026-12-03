"""Google ADK McpToolset with a python-sdk Streamable HTTP server that keeps sessions: the server restarts
and answers the old session id with HTTP 404. Usage: .venv-py/bin/python probes/adk-session-pyserver.py"""
import asyncio, os, signal, subprocess, sys

PORT = 3396
if sys.argv[1:] == ["server"]:
    from mcp.server.mcpserver import MCPServer  # python-sdk 2.x
    srv = MCPServer("lab")

    @srv.tool()
    def echo(text: str) -> str:
        return text

    srv.run(transport="streamable-http", port=PORT)
    sys.exit()


def start():
    p = subprocess.Popen([sys.executable, __file__, "server"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    import time, urllib.request
    for _ in range(50):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/mcp", timeout=0.2)
        except Exception as e:
            if "HTTP Error" in str(e):
                return p
        time.sleep(0.2)
    return p


async def main():
    from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams
    server = start()
    toolset = McpToolset(connection_params=StreamableHTTPConnectionParams(url=f"http://127.0.0.1:{PORT}/mcp"))
    session = await toolset._mcp_session_manager.create_session()
    print("before restart:", (await session.call_tool("echo", {"text": "hi"})).content[0].text)
    os.killpg(server.pid, signal.SIGKILL)
    server = start()
    for i in range(2):
        try:
            session = await toolset._mcp_session_manager.create_session()
            r = await session.call_tool("echo", {"text": f"after {i}"})
            print(f"after restart #{i + 1}:", r.content[0].text if not r.isError else f"isError {r.content}")
        except BaseException as e:
            from google.adk.tools.mcp_tool.mcp_session_manager import _is_session_terminated_error
            err = getattr(e, "error", None)
            print(f"after restart #{i + 1}: raised {type(e).__name__}: {e} | code={getattr(err, 'code', None)} | ADK sees session terminated: {_is_session_terminated_error(e)}")
    os.killpg(server.pid, signal.SIGKILL)
    await toolset.close()


asyncio.run(main())
