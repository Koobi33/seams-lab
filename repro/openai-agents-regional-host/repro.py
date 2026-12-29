"""The same agent on api.openai.com and on eu.api.openai.com, OpenAI's own host for projects with European data residency.

Nothing leaves this machine: a mock transport records each request and answers like the API does:
400 for max_tokens with o4-mini, and usage in a Chat Completions stream only when stream_options asks for it."""
import asyncio, json

import httpx2
from openai import AsyncOpenAI, DefaultAsyncHttpxClient
from agents import Agent, ModelSettings, OpenAIChatCompletionsModel, OpenAIResponsesModel, RunConfig, Runner, set_trace_processors
from agents.tracing import TracingProcessor

MODEL, sent, spans, cut = "o4-mini", {}, [], False


class Spans(TracingProcessor):
    def on_span_end(self, span): spans.append(span.span_data.export())
    def on_span_start(self, span): pass
    def on_trace_start(self, trace): pass
    def on_trace_end(self, trace): pass
    def shutdown(self): pass
    def force_flush(self): pass


def answer(request: httpx2.Request) -> httpx2.Response:
    global sent
    sent = json.loads(request.content)
    if request.url.path.endswith("/responses"):
        message = dict(id="m1", type="message", role="assistant", status="completed", content=[dict(type="output_text", text="Hello.", annotations=[])])
        return httpx2.Response(200, json=dict(id="resp_123", object="response", created_at=1, model=MODEL, status="completed", output=[message], tools=[], tool_choice="auto", parallel_tool_calls=True))
    if "max_tokens" in sent:
        return httpx2.Response(400, json={"error": dict(message="Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", type="invalid_request_error", param="max_tokens", code="unsupported_parameter")})

    def chunk(choices, **extra):
        return "data: " + json.dumps(dict(id="c1", object="chat.completion.chunk", created=1, model=MODEL, choices=choices, **extra)) + "\n\n"
    body = chunk([dict(index=0, delta=dict(role="assistant", content="Let me look that up."), finish_reason=None)])
    if not cut:
        body += chunk([dict(index=0, delta={}, finish_reason="stop")])
        if (sent.get("stream_options") or {}).get("include_usage"):
            body += chunk([], usage=dict(prompt_tokens=90, completion_tokens=10, total_tokens=100))
        body += "data: [DONE]\n\n"
    return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=body.encode())


async def main():
    global cut
    set_trace_processors([Spans()])
    for host in ("api.openai.com", "eu.api.openai.com"):
        client = AsyncOpenAI(api_key="x", base_url=f"https://{host}/v1", http_client=DefaultAsyncHttpxClient(transport=httpx2.MockTransport(answer)))

        async def chat(settings=ModelSettings()):
            result = Runner.run_streamed(Agent(name="a", model=OpenAIChatCompletionsModel(MODEL, client), model_settings=settings), "Hi")
            try:
                async for _ in result.stream_events():
                    pass
            except Exception as e:
                return f"{type(e).__name__}: {str(e)[:140]}"
            return f"final_output={result.final_output!r}, total_tokens={result.context_wrapper.usage.total_tokens}"

        print(f"\n{host}")
        print("  Chat Completions, max_tokens=256:     ", await chat(ModelSettings(max_tokens=256)))
        print("  Chat Completions, a normal stream:    ", await chat())
        cut = True
        print("  Chat Completions, no finish_reason:   ", await chat())
        cut = False
        await Runner.run(Agent(name="a", model=OpenAIResponsesModel(MODEL, client)), "Hi", run_config=RunConfig(trace_include_sensitive_data=False))
        print("  Responses, default prompt_cache_key:  ", "sent" if sent.get("prompt_cache_key") else "not sent")
        print("  Responses, response_id in a redacted span:", next(s for s in reversed(spans) if s and s["type"] == "response")["response_id"])


asyncio.run(main())
