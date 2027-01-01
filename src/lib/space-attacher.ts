// Client middleware that attaches the active Space id to every server-function
// call so the server can scope data to the selected sub-account. The server
// always re-validates membership, so this header is a hint, not a trust anchor.
import { createMiddleware } from "@tanstack/react-start";
import { VIEW_AS_HEADER, readViewAs } from "@/lib/view-as";

export const ACTIVE_SPACE_KEY = "activeSpaceId";

export const attachActiveSpace = createMiddleware({ type: "function" }).client(async ({ next }) => {
  let spaceId: string | null = null;
  try {
    if (typeof window !== "undefined") {
      spaceId = window.localStorage.getItem(ACTIVE_SPACE_KEY);
    }
  } catch {
    spaceId = null;
  }
  const headers: Record<string, string> = {};
  if (spaceId) headers["x-space-id"] = spaceId;
  // Super admin "view as" preview; the server ignores it for everyone else.
  const viewAs = readViewAs();
  if (viewAs) headers[VIEW_AS_HEADER] = viewAs;
  return next({ headers });
});
