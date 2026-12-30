import json
import uuid
from typing import Any

from langchain.agents import create_agent
from langchain.tools import ToolRuntime, tool
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langgraph.types import interrupt


# The headless tool of the docs: the page has the implementation.
def _interrupt_for_client(tool_name: str, args: dict[str, Any], runtime: ToolRuntime) -> Any:
    return interrupt({"type": "tool", "tool_call": {"id": runtime.tool_call_id, "name": tool_name, "args": args}})


@tool("memory_put", description="Store a memory in the user's browser.")
def memory_put(key: str, value: Any, runtime: ToolRuntime) -> Any:
    return _interrupt_for_client("memory_put", {"key": key, "value": value}, runtime)


class Scripted(BaseChatModel):
    """Two memory_put calls in one response, then the answer. Refuses a call without a result, as the providers do."""

    _llm_type = "scripted"

    def bind_tools(self, tools, **kwargs):
        return self

    def _stream(self, messages, stop=None, run_manager=None, **kwargs):
        done = {m.tool_call_id for m in messages if m.type == "tool"}
        for call in [c for m in messages if m.type == "ai" for c in m.tool_calls]:
            if call["id"] not in done:
                raise ValueError(f"400 No tool output found for function call {call['id']}.")
        if done:
            yield ChatGenerationChunk(message=AIMessageChunk("Done."))
            return
        for index, args in enumerate([{"key": "name", "value": "Ada"}, {"key": "city", "value": "Riga"}]):
            text = json.dumps(args)
            pieces = [("memory_put", f"call_{uuid.uuid4().hex[:8]}", "")] + [(None, None, text[i : i + 8]) for i in range(0, len(text), 8)]
            for name, id, args in pieces:
                chunk = {"name": name, "id": id, "args": args, "index": index}
                yield ChatGenerationChunk(message=AIMessageChunk("", tool_call_chunks=[chunk]))

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        message = sum((c.message for c in self._stream(messages)), AIMessageChunk(""))
        return ChatResult(generations=[ChatGeneration(message=AIMessage(message.text, tool_calls=message.tool_calls))])


agent = create_agent(model=Scripted(), tools=[memory_put])
