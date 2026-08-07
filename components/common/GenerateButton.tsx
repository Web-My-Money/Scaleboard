"use client";

import { useCan } from "@/components/auth/PermissionsProvider";
import type { Action } from "@/lib/permissions";

/**
 * The single action button used by every module view. Centralises the three
 * states the views were each re-implementing (and mostly getting wrong):
 * permission-denied, in-flight with a cancel affordance, and idle.
 */
export function GenerateButton({
  action,
  isRunning,
  onRun,
  onCancel,
  label,
  runningLabel = "Generating…",
  deniedLabel = "You don't have permission to run this",
  disabled = false,
  className = "btn-primary",
}: {
  action: Action;
  isRunning: boolean;
  onRun: () => void;
  onCancel?: () => void;
  label: string;
  runningLabel?: string;
  deniedLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const allowed = useCan(action);

  if (!allowed) {
    return (
      <button type="button" className={className} disabled title={deniedLabel} aria-disabled="true">
        {label}
      </button>
    );
  }

  if (isRunning) {
    return (
      <div className="flex items-center gap-2">
        <button type="button" className={className} disabled aria-busy="true">
          <span className="spinner mr-2 align-middle" aria-hidden="true" />
          {runningLabel}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-xs hover:underline"
            style={{ color: "var(--color-secondary)" }}
          >
            Cancel
          </button>
        )}
      </div>
    );
  }

  return (
    <button type="button" className={className} onClick={onRun} disabled={disabled}>
      {label}
    </button>
  );
}
