import asyncio
import json

from pydantic_ai import Agent, DeferredToolRequests, ModelRequest
from pydantic_ai.conversation import Conversation
from pydantic_ai.conversation_store import InMemoryConversationStore
from pydantic_ai.models.function import DeltaToolCall, FunctionModel
from pydantic_ai.tools import ToolDefinition
from pydantic_ai.toolsets import ExternalToolset
from pydantic_ai.ui.vercel_ai import VercelAIAdapter

store = InMemoryConversationStore()


async def model(messages, info):
    # While this request is running, another one saves its turn of the same conversation.
    other_turn = [ModelRequest.user_text_prompt('Another message')]
    await store.save(Conversation(messages=other_turn, conversation_id='chat-1'))
    yield {0: DeltaToolCall('add_line', '{"item": "stair carry"}', tool_call_id='call_1')}


agent = Agent(
    FunctionModel(stream_function=model),
    toolsets=[ExternalToolset([ToolDefinition(name='add_line')])],  # runs in the browser
    output_type=[str, DeferredToolRequests],
)


async def main():
    message = {'id': 'u1', 'role': 'user', 'parts': [{'type': 'text', 'text': 'Add a stair carry.'}]}
    body = {'id': 'chat-1', 'trigger': 'submit-message', 'messages': [message]}
    adapter = VercelAIAdapter(
        agent=agent,
        run_input=VercelAIAdapter.build_run_input(json.dumps(body).encode()),
        sdk_version=6,
        conversation_store=store,
    )
    async for chunk in adapter.encode_stream(adapter.run_stream()):
        print(chunk.strip())


asyncio.run(main())
