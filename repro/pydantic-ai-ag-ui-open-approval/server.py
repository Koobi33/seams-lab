# /// script
# requires-python = ">=3.11"
# dependencies = ["pydantic-ai-slim[ag-ui]==2.85.0", "uvicorn"]
# ///
"""AGUIAdapter with a conversation store. docs/ui/overview.md recommends keeping the history on the server for tools that need approval."""
import uvicorn
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

from pydantic_ai import Agent, DeferredToolRequests
from pydantic_ai.conversation_store import InMemoryConversationStore
from pydantic_ai.messages import ToolReturnPart, UserPromptPart
from pydantic_ai.models.function import DeltaToolCall, FunctionModel
from pydantic_ai.ui.ag_ui import AGUIAdapter


async def model(messages, info):
    last = messages[-1].parts[-1]
    if isinstance(last, UserPromptPart) and last.content == 'Delete old.log':
        yield {0: DeltaToolCall(name='delete_file', json_args='{"path": "old.log"}', tool_call_id='call-1')}
    else:
        yield last.content if isinstance(last, ToolReturnPart) else 'It is Tuesday.'


agent = Agent(FunctionModel(stream_function=model), output_type=[str, DeferredToolRequests])
store = InMemoryConversationStore()
deleted = []


@agent.tool_plain(requires_approval=True)
def delete_file(path: str) -> str:
    deleted.append(path)
    return f'{path} deleted'


async def chat(request):
    return await AGUIAdapter.dispatch_request(request, agent=agent, conversation_store=store)


async def state(request):
    conversation = await store.load('thread-1')
    waiting = conversation and conversation.deferred_tool_requests
    return JSONResponse({'waiting': [call.tool_call_id for call in waiting.approvals] if waiting else [], 'deleted': deleted})


app = Starlette(routes=[Route('/chat', chat, methods=['POST']), Route('/state', state)])
uvicorn.run(app, port=8791, log_level='warning')
