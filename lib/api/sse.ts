const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  // Stops nginx/proxies buffering the stream into one lump at the end.
  "X-Accel-Buffering": "no",
} as const;

export type SseSend = (event: object) => void;

/**
 * Wraps a generation handler in an SSE response.
 *
 * Replaces the hand-rolled ReadableStream that was copy-pasted into every AI
 * route, and adds the piece they all missed: enqueueing after the client
 * disconnects throws, which surfaced as an unhandled rejection rather than a
 * clean shutdown.
 */
export function sseResponse(
  handler: (send: SseSend) => Promise<void>,
  options: { signal?: AbortSignal } = {},
): Response {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send: SseSend = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true; // client hung up mid-write
        }
      };

      const onAbort = () => {
        closed = true;
      };
      options.signal?.addEventListener("abort", onAbort);

      try {
        await handler(send);
      } catch (err) {
        send({ type: "error", error: err instanceof Error ? err.message : String(err) });
      } finally {
        options.signal?.removeEventListener("abort", onAbort);
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed by the runtime
        }
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
