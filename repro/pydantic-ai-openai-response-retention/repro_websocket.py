"""The same with openai_transport='websocket' and no other setting, against a local WebSocket server."""

import asyncio
import json
from dataclasses import replace
from datetime import timedelta

from openai import AsyncOpenAI
from websockets.asyncio.server import serve

from pydantic_ai import Agent, ModelHTTPError, ModelResponse
from pydantic_ai.models.openai import OpenAIResponsesModel, OpenAIResponsesModelSettings
from pydantic_ai.providers.openai import OpenAIProvider

stored: set[str] = set()  # the responses OpenAI still has


async def responses_api(socket):
    async for raw in socket:
        body = json.loads(raw)
        lane = {'stream_id': body['stream_id']} if 'stream_id' in body else {}
        previous = body.get('previous_response_id')
        print(f'    sent: previous_response_id={previous}, {len(body["input"])} input item(s)')
        if previous and previous not in stored:
            error = {
                'type': 'invalid_request_error',
                'code': 'previous_response_not_found',
                'message': f"Previous response with id '{previous}' not found.",
                'param': 'previous_response_id',
            }
            await socket.send(json.dumps({'type': 'error', 'status': 400, 'error': error, **lane}))
            continue
        response_id = f'resp_{len(stored) + 1}'
        stored.add(response_id)
        text = {'type': 'output_text', 'text': 'Hi, Maria!', 'annotations': []}
        message = {'type': 'message', 'id': 'msg_1', 'role': 'assistant', 'status': 'completed', 'content': [text]}
        response = {'id': response_id, 'object': 'response', 'created_at': 0, 'model': body['model'], 'store': True}
        options = {'parallel_tool_calls': True, 'tool_choice': 'auto', 'tools': []}
        started = {**response, **options, 'status': 'in_progress', 'output': []}
        at = {'item_id': 'msg_1', 'output_index': 0, 'content_index': 0}
        events = [
            {'type': 'response.created', 'response': started},
            {'type': 'response.output_item.added', 'output_index': 0, 'item': {**message, 'content': []}},
            {'type': 'response.content_part.added', **at, 'part': {**text, 'text': ''}},
            {'type': 'response.output_text.delta', **at, 'delta': text['text'], 'logprobs': []},
            {'type': 'response.output_item.done', 'output_index': 0, 'item': message},
            {'type': 'response.completed', 'response': {**started, 'status': 'completed', 'output': [message]}},
        ]
        for number, event in enumerate(events):
            await socket.send(json.dumps({**event, **lane, 'sequence_number': number}))


async def run(title, history, port):
    print(title)
    # The host name stays api.openai.com, only the TCP connection goes to the local server.
    client = AsyncOpenAI(api_key='test', websocket_base_url='ws://api.openai.com/v1')
    model = OpenAIResponsesModel(
        'gpt-5.6',
        provider=OpenAIProvider(openai_client=client),
        websocket_connection_options={'host': '127.0.0.1', 'port': port},
    )
    agent = Agent(model, model_settings=OpenAIResponsesModelSettings(openai_transport='websocket'))
    try:
        result = await agent.run('Hello', message_history=history)
    except ModelHTTPError as error:
        print(f'    {error.status_code} {error.body["code"]}')
    else:
        print(f'    {result.output}')
        return result.all_messages()


async def main():
    async with serve(responses_api, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        history = await run('day 0', [], port)
        await run('day 0, second message', history, port)

        stored.clear()
        age = timedelta(days=31)
        history = [replace(m, timestamp=m.timestamp - age) if isinstance(m, ModelResponse) else m for m in history]
        await run('day 31', history, port)
        await run('day 31, once more', history, port)


asyncio.run(main())
