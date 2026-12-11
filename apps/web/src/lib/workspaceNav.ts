export type WorkspaceRouteHref =
  | "/dashboard"
  | "/dashboard/search"
  | "/dashboard/chat";

/**
 * Sanitizes an internal redirect destination so open-redirect URLs are rejected.
 */
export function sanitizeNextPath(nextPath: string | null | undefined): string {
  if (
    !nextPath ||
    !nextPath.startsWith("/") ||
    nextPath.startsWith("//") ||
    nextPath.startsWith("/\\")
  ) {
    return "/dashboard";
  }
  return nextPath;
}

/**
 * Returns true when the given pathname corresponds to a workspace navigation item.
 */
export function isWorkspaceNavItemActive(
  pathname: string,
  href: WorkspaceRouteHref,
): boolean {
  if (href === "/dashboard") {
    return pathname === "/dashboard";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Builds the URL-encoded RAG Chat entry point URL scoped to a specific document.
 */
export function buildDocumentChatHref(documentId: string): string {
  return `/dashboard/chat?documentId=${encodeURIComponent(documentId)}`;
}
