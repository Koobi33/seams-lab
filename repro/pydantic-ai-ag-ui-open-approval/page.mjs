// One user and the official AG-UI client. The page is reloaded while the approval waits.
import { HttpAgent } from '@ag-ui/client';

const url = 'http://127.0.0.1:8791';
const openPage = () => new HttpAgent({ url: `${url}/chat`, threadId: 'thread-1' });

async function run(page, label, params) {
  let end;
  const watch = {
    onRunFinishedEvent: ({ event }) => { end = `RUN_FINISHED ${event.outcome?.type}`; },
    onRunErrorEvent: ({ event }) => { end = `RUN_ERROR ${event.message}`; },
  };
  try { await page.runAgent(params, watch); } catch (error) { end ??= `not sent: ${error.message}`; }
  console.log(`${label}\n    ${end}\n    server: ${await (await fetch(`${url}/state`)).text()}`);
}

const page = openPage();
page.addMessage({ id: 'm1', role: 'user', content: 'Delete old.log' });
await run(page, 'Delete old.log');
const [interrupt] = page.pendingInterrupts;
page.addMessage({ id: 'm2', role: 'user', content: 'What day is it?' });
await run(page, 'What day is it? (same page)');

const reloaded = openPage();
reloaded.addMessage({ id: 'm3', role: 'user', content: 'What day is it?' });
await run(reloaded, 'What day is it? (after a reload)');
await run(openPage(), 'approve call-1', {
  resume: [{ interruptId: interrupt.id, status: 'resolved', payload: { approved: true } }],
});
