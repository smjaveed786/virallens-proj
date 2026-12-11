import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDocumentChatHref,
  isWorkspaceNavItemActive,
  sanitizeNextPath,
} from "@/lib/workspaceNav";

describe("Workspace navigation and document chat entry helpers", () => {
  it("highlights Documents only on /dashboard and Search/RAG Chat on their subroutes", () => {
    assert.equal(isWorkspaceNavItemActive("/dashboard", "/dashboard"), true);
    assert.equal(
      isWorkspaceNavItemActive("/dashboard", "/dashboard/search"),
      false,
    );
    assert.equal(
      isWorkspaceNavItemActive("/dashboard", "/dashboard/chat"),
      false,
    );

    assert.equal(
      isWorkspaceNavItemActive("/dashboard/search", "/dashboard/search"),
      true,
    );
    assert.equal(
      isWorkspaceNavItemActive("/dashboard/search", "/dashboard"),
      false,
    );

    assert.equal(
      isWorkspaceNavItemActive("/dashboard/chat", "/dashboard/chat"),
      true,
    );
    assert.equal(
      isWorkspaceNavItemActive("/dashboard/chat/abc", "/dashboard/chat"),
      true,
    );
    assert.equal(
      isWorkspaceNavItemActive("/dashboard/chat", "/dashboard"),
      false,
    );
  });

  it("builds URL-encoded chat links scoped to a document ID", () => {
    const docId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    assert.equal(
      buildDocumentChatHref(docId),
      `/dashboard/chat?documentId=${docId}`,
    );

    const specialId = "doc id/with&special=chars";
    assert.equal(
      buildDocumentChatHref(specialId),
      "/dashboard/chat?documentId=doc%20id%2Fwith%26special%3Dchars",
    );
  });

  it("sanitizes internal redirect targets and rejects open redirects", () => {
    assert.equal(
      sanitizeNextPath("/dashboard/chat?documentId=123"),
      "/dashboard/chat?documentId=123",
    );
    assert.equal(sanitizeNextPath("//evil.com"), "/dashboard");
    assert.equal(sanitizeNextPath("/\\evil.com"), "/dashboard");
    assert.equal(sanitizeNextPath("https://evil.com"), "/dashboard");
    assert.equal(sanitizeNextPath(null), "/dashboard");
  });
});
