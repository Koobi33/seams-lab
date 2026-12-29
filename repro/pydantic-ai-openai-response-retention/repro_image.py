import asyncio
import base64
import json
from dataclasses import replace
from datetime import timedelta

import httpx2
from openai import AsyncOpenAI

from pydantic_ai import Agent, ModelHTTPError, ModelResponse
from pydantic_ai.capabilities import NativeTool
from pydantic_ai.models.openai import OpenAIResponsesModel
from pydantic_ai.native_tools import ImageGenerationTool
from pydantic_ai.providers.openai import OpenAIProvider

stored: set[str] = set()  # the generated images OpenAI still has


def responses_api(request: httpx2.Request) -> httpx2.Response:
    body = json.loads(request.content)
    images = [item['id'] for item in body['input'] if item.get('type') == 'image_generation_call']
    print(f'    sent: image ids {images}')
    for image in images:
        if image not in stored:
            error = {'type': 'invalid_request_error', 'message': f"Item with id '{image}' not found.", 'param': 'input'}
            return httpx2.Response(404, json={'error': {**error, 'code': None}})
    text = {'type': 'output_text', 'text': 'Done.', 'annotations': []}
    output = [{'type': 'message', 'id': 'msg_1', 'role': 'assistant', 'status': 'completed', 'content': [text]}]
    if len(body['input']) == 1:  # the first message asks for the image
        stored.add('ig_1')
        image = base64.b64encode(b'\x89PNG\r\n\x1a\n').decode()
        output.insert(0, {'type': 'image_generation_call', 'id': 'ig_1', 'status': 'completed', 'result': image})
    response = {'id': 'resp_1', 'object': 'response', 'created_at': 0, 'model': body['model'], 'status': 'completed'}
    options = {'parallel_tool_calls': True, 'tool_choice': 'auto', 'tools': []}
    return httpx2.Response(200, json={**response, **options, 'output': output})


http_client = httpx2.AsyncClient(transport=httpx2.MockTransport(responses_api))
provider = OpenAIProvider(openai_client=AsyncOpenAI(api_key='test', http_client=http_client))
agent = Agent(OpenAIResponsesModel('gpt-5.6', provider=provider), capabilities=[NativeTool(ImageGenerationTool())])


async def run(title, prompt, history):
    print(title)
    try:
        result = await agent.run(prompt, message_history=history)
    except ModelHTTPError as error:
        print(f'    {error.status_code} {error.body["message"]}')
    else:
        print(f'    {result.output}')
        return result.all_messages()


async def main():
    history = await run('day 0', 'Draw a chocolate cake.', [])
    await run('day 0, second message', 'Are you open on Sunday?', history)

    stored.clear()
    age = timedelta(days=31)
    history = [replace(m, timestamp=m.timestamp - age) if isinstance(m, ModelResponse) else m for m in history]
    await run('day 31', 'Are you open on Sunday?', history)
    await run('day 31, once more', 'Are you open on Sunday?', history)


asyncio.run(main())
