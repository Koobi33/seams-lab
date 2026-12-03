# CrewAI MCPClient: no new session after a Streamable HTTP server restart

```
pip install crewai
python repro.py
```

Output on crewai 1.15.48 (mcp 1.30.0):

```
before restart: before restart
after restart #1: ConnectionError: Operation failed after 3 attempts: Session terminated
after restart #2: ConnectionError: Operation failed after 3 attempts: Session terminated
```
