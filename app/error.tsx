"use client";

import { useEffect } from "react";

/**
 * Root error boundary. Without this a thrown CorruptArtifactError (or any
 * server-component throw) renders Next's raw stack-trace page to whoever is
 * using the app.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Scaleboard error boundary:", error);
  }, [error]);

  return (
    <main className="p-8">
      <div className="glass-card-elevated p-8 max-w-lg mx-auto mt-16 flex flex-col gap-4 text-center">
        <div className="text-3xl">⚠️</div>
        <h1 className="text-lg font-bold" style={{ color: "var(--color-text)" }}>
          Something went wrong
        </h1>
        <p className="text-sm" style={{ color: "var(--color-secondary)" }}>
          {error.message || "An unexpected error occurred."}
        </p>
        {error.digest && (
          <code className="font-mono text-xs bg-glass-surface px-2 py-1 rounded-sm-token">
            {error.digest}
          </code>
        )}
        <div className="flex gap-2 justify-center mt-2">
          <button onClick={reset} className="btn-primary">
            Try again
          </button>
          <a href="/" className="text-sm self-center hover:underline" style={{ color: "var(--color-secondary)" }}>
            Back to dashboard
          </a>
        </div>
      </div>
    </main>
  );
}
