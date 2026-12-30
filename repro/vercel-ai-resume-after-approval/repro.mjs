import { Chat } from '@ai-sdk/react';
import { createUIMessageStreamResponse, DefaultChatTransport } from 'ai';
import { convertArrayToReadableStream } from 'ai/test';

// The stream of the request that carried the approval, as streamText sends it.
const continuation = [
  { type: 'start', messageId: 'a1' },
  { type: 'tool-output-available', toolCallId: 'call-1', output: { price: 12 } },
  { type: 'start-step' },
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: 'Updated.' },
  { type: 'text-end', id: 't1' },
  { type: 'finish-step' },
  { type: 'finish' },
];

for (const options of [{}, { resumeStreamIsReplay: false }]) {
  const chat = new Chat({
    messages: [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Set the price to 12' }] },
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-setPrice',
            toolCallId: 'call-1',
            state: 'approval-responded',
            input: { price: 12 },
            approval: { id: 'ap-1', approved: true },
          },
        ],
      },
    ],
    transport: new DefaultChatTransport({
      ...options,
      fetch: async () =>
        createUIMessageStreamResponse({ stream: convertArrayToReadableStream(continuation) }),
    }),
  });
  await chat.resumeStream(); // useChat({ resume: true }) does this on mount
  console.log(options, chat.status, chat.error?.message);
  console.log('  parts:', chat.lastMessage.parts.map((part) => part.text ?? part.state ?? part.type));
}
