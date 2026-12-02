// Probe: an MCP isError result in the UI message stream (what useChat renders). Real model via xAI.
// Usage: tsx probes/iserror-ui.ts
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import { xai } from '@ai-sdk/xai';
import { readUIMessageStream, stepCountIs, streamText } from 'ai';

const mcp = await createMCPClient({ transport: new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] }) });
try {
    const result = streamText({
        model: xai(process.env.SEAMS_MODEL ?? 'grok-4.20-0309-non-reasoning'),
        tools: await mcp.tools(),
        stopWhen: stepCountIs(3),
        prompt: 'Call the fail tool once with mode "isError", then tell me in one sentence whether the call succeeded.'
    });
    let last;
    for await (const m of readUIMessageStream({ stream: result.toUIMessageStream() })) last = m;
    for (const p of last!.parts) if (p.type.startsWith('tool-') || p.type === 'dynamic-tool') console.log('UI part:', JSON.stringify(p));
    console.log('steps tool parts:', (await result.steps).map(s => s.content.filter(c => c.type.startsWith('tool-')).map(c => c.type)));
    console.log('final text:', await result.text);
} finally {
    await mcp.close();
}
