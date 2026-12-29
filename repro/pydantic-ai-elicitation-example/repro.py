import asyncio
import builtins
from typing import Any

from fastmcp.client.elicitation import ElicitResult
from mcp.server.mcpserver import Context, MCPServer
from mcp.types import (
    ElicitRequest,
    ElicitRequestFormParams,
    ElicitRequestParams,
    ElicitRequestURLParams,
    InputRequiredResult,
)

from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset
from pydantic_ai.models.test import TestModel

shop = MCPServer('Shop')


@shop.tool(structured_output=False)
async def buy_kettle(ctx: Context):
    if ctx.input_responses:
        return f'the shop got: {ctx.input_responses["pay"].model_dump(exclude_none=True)}'
    params = ElicitRequestURLParams(message='Pay for the kettle', url='https://shop.example/pay/42')
    return InputRequiredResult(input_requests={'pay': ElicitRequest(params=params)}, request_state='42')


# The first lines of `handle_elicitation` from docs/mcp/client.md
async def handle_elicitation(
    message: str, response_type: type | None, params: ElicitRequestParams, context: object
) -> ElicitResult[dict[str, Any]]:
    print(f'\n{message}')

    if not isinstance(params, ElicitRequestFormParams) or not params.requested_schema:
        response = input('Response: ')
        return ElicitResult(action='accept', content={'response': response})

    raise NotImplementedError('the form part of the example')


def type_no(prompt: str) -> str:
    print(f'{prompt}no')
    return 'no'


builtins.input = type_no
agent = Agent(TestModel(), toolsets=[MCPToolset(shop, elicitation_handler=handle_elicitation)])
print(asyncio.run(agent.run('Buy the kettle')).output)
