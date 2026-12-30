// After the user approves a tool call, useChat shows the assistant's message a second time.
// No API key needed: the model is scripted, the page is the class behind `useChat`.
import { Chat } from '@ai-sdk/react';
import { Agent, RunState, run, setTracingDisabled, tool } from '@openai/agents';
import { ScriptedModel, assistantMessage, functionCall } from '@openai/agents/testing';
import { createAiSdkUiMessageStreamResponse } from '@openai/agents-extensions/ai-sdk-ui';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai';
import { z } from 'zod';

setTracingDisabled(true);

const agent = new Agent({
  name: 'Dispatcher',
  model: new ScriptedModel([
    [
      assistantMessage('Order 1042 needs a stair carry.'),
      functionCall('add_line', { order: '1042' }, { callId: 'call_1' }),
    ],
    [assistantMessage('Added.')],
  ]),
  tools: [
    tool({
      name: 'add_line',
      description: 'Adds a paid line to an order.',
      parameters: z.object({ order: z.string() }),
      needsApproval: true,
      execute: async () => 'ok',
    }),
  ],
});

// The route: a new message starts a run, an answered approval resumes the saved run.
let saved;
async function POST(req) {
  const { messages } = await req.json();
  let input = messages.at(-1).parts.map((part) => part.text ?? '').join('');
  if (saved) {
    input = await RunState.fromString(agent, saved);
    input.approve(input.getInterruptions()[0]);
  }
  const stream = await run(agent, input, { stream: true });
  stream.completed.then(() => (saved = stream.state.toString()));
  return createAiSdkUiMessageStreamResponse(stream);
}

// The page.
let answered;
const chat = new Chat({
  transport: new DefaultChatTransport({
    api: 'http://localhost/api/chat',
    fetch: (url, init) => POST(new Request(url, init)),
  }),
  sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  onFinish: () => answered(),
});
const answer = (act) => new Promise((resolve) => ((answered = resolve), act()));

await answer(() => chat.sendMessage({ text: 'Add a stair carry to order 1042.' }));
const { approval } = chat.lastMessage.parts.find((part) => part.state === 'approval-requested');
await answer(() => chat.addToolApprovalResponse({ id: approval.id, approved: true }));

for (const { id, role, parts } of chat.messages) {
  const shown = parts.map((p) => p.text ?? (p.toolName && `[${p.toolName}: ${p.state}]`));
  console.log(`${role} (${id.slice(0, 12)}): ${shown.filter(Boolean).join(' ')}`);
}
