import asyncio
import json
from dataclasses import replace
from datetime import timedelta

import httpx2
from openai import AsyncOpenAI

from pydantic_ai import Agent, ModelHTTPError, ModelResponse
from pydantic_ai.models.openai import OpenAIResponsesModel, OpenAIResponsesModelSettings
from pydantic_ai.providers.openai import OpenAIProvider

stored: set[str] = set()  # the responses OpenAI still has


def responses_api(request: httpx2.Request) -> httpx2.Response:
    body = json.loads(request.content)
    previous = body.get('previous_response_id')
    print(f'    sent: previous_response_id={previous}, {len(body["input"])} input item(s)')
    if previous and previous not in stored:
        error = {
            'type': 'invalid_request_error',
            'code': 'previous_response_not_found',
            'message': f"Previous response with id '{previous}' not found.",
            'param': 'previous_response_id',
        }
        return httpx2.Response(400, json={'error': error})
    response_id = f'resp_{len(stored) + 1}'
    stored.add(response_id)
    text = {'type': 'output_text', 'text': 'Hi, Maria!', 'annotations': []}
    message = {'type': 'message', 'id': 'msg_1', 'role': 'assistant', 'status': 'completed', 'content': [text]}
    response = {'id': response_id, 'object': 'response', 'created_at': 0, 'model': body['model'], 'status': 'completed'}
    options = {'parallel_tool_calls': True, 'tool_choice': 'auto', 'tools': []}
    return httpx2.Response(200, json={**response, **options, 'output': [message]})


http_client = httpx2.AsyncClient(transport=httpx2.MockTransport(responses_api))
provider = OpenAIProvider(openai_client=AsyncOpenAI(api_key='test', http_client=http_client))
agent = Agent(OpenAIResponsesModel('gpt-5.6', provider=provider))


async def run(title, history, previous_response_id='auto'):
    print(title)
    settings = OpenAIResponsesModelSettings()
    if previous_response_id:
        settings['openai_previous_response_id'] = previous_response_id
    try:
        result = await agent.run('Hello', message_history=history, model_settings=settings)
    except ModelHTTPError as error:
        print(f'    {error.status_code} {error.body["code"]}')
    else:
        print(f'    {result.output}')
        return result.all_messages()


async def main():
    history = await run('day 0', [])
    await run('day 0, second message', history)

    stored.clear()
    age = timedelta(days=31)
    history = [replace(m, timestamp=m.timestamp - age) if isinstance(m, ModelResponse) else m for m in history]
    await run('day 31', history)
    await run('day 31, once more', history)
    await run("day 31, without 'auto'", history, previous_response_id=None)


asyncio.run(main())
