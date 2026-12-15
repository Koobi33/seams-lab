import json, sys
def send(m): sys.stdout.write(json.dumps(m)+"\n"); sys.stdout.flush()
for line in sys.stdin:
    m = json.loads(line)
    mid, meth = m.get("id"), m.get("method")
    if meth == "initialize":
        send({"jsonrpc":"2.0","id":mid,"result":{"protocolVersion":m["params"]["protocolVersion"],"capabilities":{"tools":{}},"serverInfo":{"name":"structured-only","version":"1"}}})
    elif meth == "tools/list":
        send({"jsonrpc":"2.0","id":mid,"result":{"tools":[{"name":"get_weather","description":"Weather","inputSchema":{"type":"object","properties":{}},"outputSchema":{"type":"object","properties":{"temp_c":{"type":"number"},"sky":{"type":"string"}},"required":["temp_c","sky"]}}]}})
    elif meth == "tools/call":
        send({"jsonrpc":"2.0","id":mid,"result":{"content":[],"structuredContent":{"temp_c":21.5,"sky":"clear"}}})
    elif mid is not None:
        send({"jsonrpc":"2.0","id":mid,"result":{}})
