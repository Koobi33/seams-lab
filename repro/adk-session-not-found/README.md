# Google ADK: an agent loses its MCP tools after a Streamable HTTP server restart

```
pip install google-adk
python repro.py
```

Output on google-adk 2.15.1 (mcp 2.3.0):

```
before restart: {'content': [{'type': 'text', 'text': 'hello'}], ...}
after restart #1: {'error': 'Invoking `echo()` failed as no tool with that name is available. The tools you can call are: none. ...'}
after restart #2: {'error': 'Invoking `echo()` failed as no tool with that name is available. The tools you can call are: none. ...'}
```
