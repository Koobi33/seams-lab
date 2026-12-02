// Probe: @ag-ui/langchain LangChainAgent with a real model (xAI via ChatOpenAI), events checked by
// @ag-ui/client verifyEvents. Usage: tsx probe.ts <parallel|abort|error|tool-result>
import { verifyEvents } from '@ag-ui/client';
import { EventType, type BaseEvent, type RunAgentInput } from '@ag-ui/core';
import { LangChainAgent } from '@ag-ui/langchain';
import { ChatOpenAI } from '@langchain/openai';

const scenario = process.argv[2] ?? 'parallel';
const apiKey = scenario === 'error' ? 'bad-key' : process.env.XAI_API_KEY;
const model = new ChatOpenAI({ model: 'grok-4.20-0309-non-reasoning', apiKey, configuration: { baseURL: 'https://api.x.ai/v1' } });
const agent = new LangChainAgent({
    chainFn: async ({ messages, tools, signal }) => model.bindTools(tools).stream(messages, { signal }),
});

const weatherTool = {
    name: 'get_weather',
    description: 'Weather for a city',
    parameters: { type: 'object', properties: { city: { type: 'string', description: 'City name' } }, required: ['city'] },
};
const base: RunAgentInput = {
    threadId: 't1',
    runId: 'r1',
    state: {},
    tools: [weatherTool],
    context: [],
    forwardedProps: {},
    messages: [{ id: 'u1', role: 'user', content: 'Get the weather for Oslo, Paris and Tokyo. Call the tool for all three at once.' }],
};
if (scenario === 'tool-result') {
    base.messages = [
        { id: 'u1', role: 'user', content: 'What is the weather in Oslo?' },
        { id: 'a1', role: 'assistant', content: '', toolCalls: [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Oslo"}' } }] },
        { id: 't1', role: 'tool', toolCallId: 'call_1', content: '{"city":"Oslo","tempC":7}' },
    ];
}

const events: BaseEvent[] = [];
const sub = agent
    .run(base)
    .pipe(verifyEvents(false))
    .subscribe({
        next: e => events.push(e),
        error: e => console.log('stream error:', String(e).slice(0, 300)),
        complete: () => console.log('complete'),
    });
if (scenario === 'abort') setTimeout(() => agent.abortRun(), 400);

await new Promise(r => setTimeout(r, scenario === 'abort' ? 6000 : 30000));
sub.unsubscribe();
const types = events.map(e => e.type);
console.log('events:', types.join(' '));
const starts = events.filter(e => e.type === EventType.TOOL_CALL_START) as any[];
for (const s of starts) {
    const args = (events.filter(e => e.type === EventType.TOOL_CALL_ARGS && (e as any).toolCallId === s.toolCallId) as any[]).map(e => e.delta).join('');
    console.log(`tool ${s.toolCallId} ${s.toolCallName} args=${args}`);
}
const text = (events.filter(e => e.type === EventType.TEXT_MESSAGE_CONTENT) as any[]).map(e => e.delta).join('');
if (text) console.log('text:', text.slice(0, 200));
const err = events.find(e => e.type === EventType.RUN_ERROR) as any;
if (err) console.log('RUN_ERROR:', String(err.message).slice(0, 200));
process.exit(0);
