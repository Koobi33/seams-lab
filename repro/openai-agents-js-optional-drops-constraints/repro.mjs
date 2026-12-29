// One .optional() field in a Zod tool schema removes the constraints of every other field. No API key needed.
import { RunContext, invokeFunctionTool, tool } from '@openai/agents';
import { z } from 'zod';

for (const [label, note] of [
  ['nullable', z.string().nullable()],
  ['optional', z.string().optional()],
]) {
  const book = tool({
    name: 'book_visit',
    description: 'Book a visit',
    parameters: z.object({
      when: z.iso.datetime({ offset: true }),
      minutes: z.number().int().min(15).max(120),
      guests: z.array(z.string()).max(4),
      note,
    }),
    execute: ({ when }) => `booked for ${when}`,
  });
  const { when, minutes, guests } = book.parameters.properties;
  if (when.pattern) when.pattern = '...'; // shortened for the output
  console.log(`note: z.string().${label}()`);
  console.log('  strict ', book.strict);
  console.log('  when   ', JSON.stringify(when));
  console.log('  minutes', JSON.stringify(minutes));
  console.log('  guests ', JSON.stringify(guests));

  // The time has no offset: the first schema forbids this call, the second allows it. Zod rejects it both times.
  const input = JSON.stringify({ when: '2026-12-30T10:00:00', minutes: 30, guests: [], note: null });
  console.log('  call   ', await invokeFunctionTool({ tool: book, runContext: new RunContext(), input }));
}
