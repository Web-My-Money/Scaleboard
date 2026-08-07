"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type GenerationPhase = "idle" | "generating" | "done" | "error";

export interface SseEvent {
  type: string;
  [key: string]: unknown;
}

export interface UseSseGenerationOptions {
  /** Called for every decoded event. Return true once usable data has landed. */
  onEvent: (event: SseEvent) => boolean | void;
  /** Reset local state before a run starts. */
  onStart?: () => void;
}

export interface RunOutcome {
  ok: boolean;
  /** Set when the run failed; null when it succeeded or was cancelled. */
  error: string | null;
  cancelled: boolean;
}

export interface UseSseGeneration {
  phase: GenerationPhase;
  status: string;
  error: string | null;
  isRunning: boolean;
  /**
   * POSTs to `url` and streams the response. Resolves with the outcome so
   * callers can branch without reading state that hasn't re-rendered yet.
   */
  run: (url: string, body?: unknown) => Promise<RunOutcome>;
  cancel: () => void;
  reset: () => void;
  setPhase: (phase: GenerationPhase) => void;
}

/**
 * Shared driver for the app's SSE generation endpoints.
 *
 * Replaces seven near-identical reader loops that were copy-pasted across the
 * module views. Beyond deduplication this adds what none of them had:
 *
 * - an AbortController, so navigating away or hitting Cancel actually stops
 *   the upstream model call instead of silently billing it to completion;
 * - a partial-buffer flush, so a final event without a trailing blank line
 *   isn't dropped;
 * - "keep whatever arrived" semantics, so a stream that breaks after real data
 *   lands shows the data instead of an error.
 */
export function useSseGeneration(options: UseSseGenerationOptions): UseSseGeneration {
  const { onEvent, onStart } = options;

  const [phase, setPhase] = useState<GenerationPhase>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  // Keep the latest callback without making `run` a new function each render.
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (mountedRef.current) {
      setPhase("idle");
      setStatus("");
    }
  }, []);

  const reset = useCallback(() => {
    setPhase("idle");
    setStatus("");
    setError(null);
  }, []);

  const run = useCallback(
    async (url: string, body?: unknown): Promise<RunOutcome> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      setPhase("generating");
      setError(null);
      setStatus("");
      onStart?.();

      let gotData = false;
      let streamError: string | null = null;

      const handle = (event: SseEvent) => {
        if (event.type === "phase") {
          setStatus(String(event.label ?? ""));
          return;
        }
        if (event.type === "error") {
          streamError = String(event.error ?? "Generation failed");
          setError(streamError);
          setPhase("error");
          return;
        }
        if (onEventRef.current(event)) gotData = true;
      };

      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body ?? {}),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          const payload = await res.json().catch(() => null);
          throw new Error(payload?.error ?? `Request failed (HTTP ${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let split = buffer.indexOf("\n\n");
          while (split >= 0) {
            const frame = buffer.slice(0, split).trim();
            buffer = buffer.slice(split + 2);
            split = buffer.indexOf("\n\n");
            const parsed = parseFrame(frame);
            if (parsed) handle(parsed);
          }
        }

        // Flush a trailing frame that arrived without its blank-line terminator.
        const trailing = parseFrame(buffer.trim());
        if (trailing) handle(trailing);

        if (mountedRef.current) {
          setPhase((current) => (current === "error" ? current : gotData ? "done" : "idle"));
        }
        return { ok: !streamError && gotData, error: streamError, cancelled: false };
      } catch (err) {
        if (controller.signal.aborted) {
          return { ok: false, error: null, cancelled: true }; // user cancelled — not an error
        }
        const message = err instanceof Error ? err.message : String(err);
        if (mountedRef.current) {
          if (gotData) {
            // The stream broke after usable output arrived. Showing it beats
            // throwing away a generation the client already paid for.
            setPhase("done");
          } else {
            setError(message);
            setPhase("error");
          }
        }
        return { ok: gotData, error: gotData ? null : message, cancelled: false };
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [onStart],
  );

  return {
    phase,
    status,
    error,
    isRunning: phase === "generating",
    run,
    cancel,
    reset,
    setPhase,
  };
}

function parseFrame(frame: string): SseEvent | null {
  if (!frame.startsWith("data:")) return null;
  try {
    return JSON.parse(frame.slice(5).trim()) as SseEvent;
  } catch {
    return null; // malformed chunk — skip rather than kill the stream
  }
}
