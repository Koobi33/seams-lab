// The user approves a tool call, reloads the page while the tool is running, and useChat resumes the stream.
// No API key needed: the model is a mock, and the active stream is kept in memory.
import { Chat } from '@ai-sdk/react';
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  streamText,
  tool,
  toUIMessageStream,
  UI_MESSAGE_STREAM_HEADERS,
} from 'ai';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';

const usage = { inputTokens: {}, outputTokens: {} };
const answers = [
  [
    { type: 'tool-call', toolCallId: 'call-1', toolName: 'setPrice', input: '{"price":12}' },
    { type: 'finish', finishReason: { unified: 'tool-calls' }, usage },
  ],
  [
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Updated.' },
    { type: 'text-end', id: 't' },
    { type: 'finish', finishReason: { unified: 'stop' }, usage },
  ],
];
const model = new MockLanguageModelV4({
  doStream: async () => ({ stream: convertArrayToReadableStream(answers.shift()) }),
});

const running = Promise.withResolvers();
const reloaded = Promise.withResolvers();
const ended = Promise.withResolvers();
const setPrice = tool({
  inputSchema: z.object({ price: z.number() }),
  execute: async ({ price }) => {
    running.resolve();
    await reloaded.promise;
    return { price };
  },
});

// The server: POST /api/chat and GET /api/chat/[id]/stream.
let saved = [];
let activeStream;
async function server(url, { method = 'GET', body } = {}) {
  if (method === 'GET') {
    const [stream, rest] = activeStream.tee();
    activeStream = rest;
    return new Response(stream.pipeThrough(new TextEncoderStream()), {
      headers: UI_MESSAGE_STREAM_HEADERS,
    });
  }
  const { messages } = JSON.parse(body);
  saved = messages;
  const result = streamText({
    model,
    tools: { setPrice },
    toolApproval: { setPrice: 'user-approval' },
    messages: await convertToModelMessages(messages),
  });
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      onEnd: ({ messages }) => {
        saved = messages;
        if (activeStream && answers.length === 0) ended.resolve();
      },
    }),
    consumeSseStream: ({ stream }) => (activeStream = stream),
  });
}

const openPage = () =>
  new Chat({
    messages: structuredClone(saved),
    transport: new DefaultChatTransport({ fetch: server }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  });
const show = ({ parts }) =>
  parts.map((p) => p.text ?? (p.toolCallId && `${p.type} ${p.state}`)).filter(Boolean).join(', ') || '(empty)';

const page = openPage();
await page.sendMessage({ text: 'Set the price to 12' });
const { approval } = page.lastMessage.parts.find((p) => p.approval);
page.addToolApprovalResponse({ id: approval.id, approved: true });
await running.promise;

const reloadedPage = openPage(); // useChat({ resume: true }) calls resumeStream() on mount
console.log('loaded:', show(reloadedPage.lastMessage));
const resumed = reloadedPage.resumeStream();
setTimeout(reloaded.resolve, 100);
await resumed;
await ended.promise;
console.log('page:  ', show(reloadedPage.lastMessage), '|', reloadedPage.error?.message ?? 'no error');
console.log('saved: ', show(saved.at(-1)));
