"use client";

import { createContext, useContext, useMemo } from "react";
import type { Member } from "@/lib/schemas";
import { canPerform, type Action } from "@/lib/permissions";

const CurrentUserContext = createContext<Member | null>(null);

export function PermissionsProvider({
  user,
  children,
}: {
  user: Member | null;
  children: React.ReactNode;
}) {
  return <CurrentUserContext.Provider value={user}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUser(): Member | null {
  return useContext(CurrentUserContext);
}

/**
 * Mirrors the server-side gate so the UI can disable an action instead of
 * offering it and returning a 403 after the click. The server check in
 * `requireApiPermission` remains the real boundary — this is only affordance.
 */
export function useCan(action: Action): boolean {
  const user = useCurrentUser();
  return useMemo(() => canPerform(user, action), [user, action]);
}
