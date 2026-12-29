# /// script
# requires-python = ">=3.11"
# dependencies = ["pydantic-ai-slim[ag-ui]==2.85.0"]
# ///
import asyncio

from ag_ui.core import ResumeEntry, RunAgentInput, UserMessage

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


@agent.tool_plain(requires_approval=True)
def delete_file(path: str) -> str:
    return f'{path} deleted'


async def send(run_id, text=None, resume=None):
    run_input = RunAgentInput(
        thread_id='thread-1',
        run_id=run_id,
        messages=[UserMessage(id=run_id, content=text)] if text else [],
        resume=resume,
        state={},
        tools=[],
        context=[],
        forwarded_props={},
    )
    adapter = AGUIAdapter(agent=agent, run_input=run_input, conversation_store=store)
    end = [event async for event in adapter.run_stream()][-1]
    waiting = (await store.load('thread-1')).deferred_tool_requests
    print(text or 'approve call-1')
    print('   ', end.type.value, getattr(end, 'message', None) or end.outcome.type)
    print('    waiting for approval:', [call.tool_call_id for call in waiting.approvals] if waiting else [])


async def main():
    await send('run-1', 'Delete old.log')
    await send('run-2', 'What day is it?')
    await send('run-3', resume=[ResumeEntry(interrupt_id='int-call-1', status='resolved', payload={'approved': True})])


asyncio.run(main())
