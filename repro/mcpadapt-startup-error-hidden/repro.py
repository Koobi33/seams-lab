import sys, time, threading
from mcp import StdioServerParameters
from smolagents import MCPClient
cases = {"nonexistent": StdioServerParameters(command="/nonexistent-mcp-server"),
         "exits": StdioServerParameters(command=sys.executable, args=["-c", "import sys; sys.stderr.write('boom\\n'); sys.exit(3)"])}
for name in sys.argv[1:]:
    t = time.time()
    try:
        MCPClient(cases[name], structured_output=False)
        print(name, "connected?!")
    except BaseException as e:
        print(name, f"{time.time()-t:.1f}s", type(e).__name__, str(e)[:150])
    print("threads alive:", [th.name for th in threading.enumerate() if th is not threading.main_thread()])
