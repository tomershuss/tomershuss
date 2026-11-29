/// <reference lib="webworker" />
import { SimHost } from './SimHost';
import type { FromHost, ToHost } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const host = new SimHost((msg: FromHost, transfer?: Transferable[]) => ctx.postMessage(msg, transfer ?? []));

ctx.onmessage = (e: MessageEvent<ToHost>) => host.handle(e.data);

// A MessageChannel gives a zero-delay yield to the event loop (setTimeout(0) is clamped to >= 1 ms,
// and to 4 ms when nested), so incoming messages are processed between physics slices.
const chan = new MessageChannel();
function loop(): void {
  const delay = host.tick();
  if (delay > 0) setTimeout(loop, delay);
  else chan.port2.postMessage(0);
}
chan.port1.onmessage = loop;
ctx.postMessage({ type: 'ready' } satisfies FromHost);
loop();
