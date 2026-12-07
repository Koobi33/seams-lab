# pip install "semantic-kernel[mcp]" && npm install && python repro.py
import asyncio, pathlib
from importlib.metadata import version
from semantic_kernel import Kernel
from semantic_kernel.connectors.mcp import MCPStdioPlugin

async def main():
    print("semantic-kernel", version("semantic-kernel"), "mcp", version("mcp"))
    server = str(pathlib.Path(__file__).with_name("server.mjs"))
    try:
        async with MCPStdioPlugin(name="lab", command="node", args=[server]) as plugin:
            kernel = Kernel()
            kernel.add_plugin(plugin)
            print("loaded functions:", sorted(kernel.get_plugin("lab").functions))
    except Exception as e:
        print("error:", type(e).__name__, str(e).splitlines()[0])
        cause = e
        while cause.__cause__ or cause.__context__:
            cause = cause.__cause__ or cause.__context__
        print("root cause:", type(cause).__name__, " | ".join(str(cause).splitlines()[:3]))

asyncio.run(main())
