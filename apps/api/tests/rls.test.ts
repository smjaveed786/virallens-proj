import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rlsMigrationPath = path.resolve(
  __dirname,
  "../../../supabase/migrations/202612100002_enable_rls_and_policies.sql",
);

const rlsSql = fs.readFileSync(rlsMigrationPath, "utf8");

function extractPolicies(sql: string): Array<{
  name: string;
  table: string;
  body: string;
}> {
  const policyRegex =
    /CREATE POLICY "([^"]+)"\s+ON (public\.\w+)([\s\S]*?);/g;
  const policies: Array<{ name: string; table: string; body: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = policyRegex.exec(sql)) !== null) {
    policies.push({
      name: match[1] ?? "",
      table: match[2] ?? "",
      body: match[3] ?? "",
    });
  }
  return policies;
}

function extractFunctions(sql: string): Array<{
  name: string;
  params: string;
  header: string;
  body: string;
}> {
  const fnRegex =
    /CREATE OR REPLACE FUNCTION (public\.\w+)\(([^)]*)\)([\s\S]*?)AS \$\$([\s\S]*?)\$\$;/g;
  const fns: Array<{
    name: string;
    params: string;
    header: string;
    body: string;
  }> = [];
  let match: RegExpExecArray | null;
  while ((match = fnRegex.exec(sql)) !== null) {
    fns.push({
      name: match[1] ?? "",
      params: match[2] ?? "",
      header: match[3] ?? "",
      body: match[4] ?? "",
    });
  }
  return fns;
}

describe("RLS migration circularity & security verification", () => {
  const requiredTables = [
    "public.profiles",
    "public.documents",
    "public.document_versions",
    "public.document_chunks",
    "public.conversations",
    "public.messages",
  ];

  it("enables RLS on all 6 user-owned tables", () => {
    for (const table of requiredTables) {
      assert.match(
        rlsSql,
        new RegExp(`ALTER TABLE ${table.replace(".", "\\.")} ENABLE ROW LEVEL SECURITY;`),
        `Expected RLS enabled on ${table}`,
      );
    }
  });

  it("prevents circular RLS evaluation by removing direct cross-table queries from policies", () => {
    const policies = extractPolicies(rlsSql);
    assert.ok(policies.length >= 20, "Expected policies across all 6 tables");

    for (const policy of policies) {
      // Policies must never directly SELECT/JOIN another RLS-protected table
      assert.doesNotMatch(
        policy.body,
        /\b(FROM|JOIN)\s+public\./i,
        `Policy "${policy.name}" on ${policy.table} directly queries another table and risks circular RLS recursion`,
      );
      // Every policy must target authenticated role only
      assert.match(
        policy.body,
        /\bTO authenticated\b/,
        `Policy "${policy.name}" must be scoped TO authenticated`,
      );
      // No unrestricted true policies
      assert.doesNotMatch(
        policy.body,
        /\b(USING|WITH CHECK)\s*\(\s*true\s*\)/i,
        `Policy "${policy.name}" must not allow unrestricted access`,
      );
    }
  });

  it("hardens SECURITY DEFINER helper functions with fixed search_path and privilege restrictions", () => {
    const functions = extractFunctions(rlsSql);
    const expectedNames = [
      "public.user_owns_document",
      "public.user_owns_document_version",
      "public.user_owns_conversation",
    ];

    assert.deepEqual(
      functions.map((f) => f.name).sort(),
      expectedNames.sort(),
    );

    for (const fn of functions) {
      assert.match(fn.header, /\bSECURITY DEFINER\b/);
      assert.match(fn.header, /\bSET search_path = public, pg_temp\b/);
      assert.match(fn.body, /\bauth\.uid\(\) IS NOT NULL\b/);
      assert.match(fn.body, /\bauth\.uid\(\)/);
      // Helper functions must never accept a user_id parameter
      assert.doesNotMatch(fn.params, /user_id/i);
      // Must not call other RLS helpers recursively
      assert.doesNotMatch(fn.body, /user_owns_/);

      assert.match(
        rlsSql,
        new RegExp(`REVOKE ALL ON FUNCTION ${fn.name.replace(".", "\\.")}\\([^)]*\\) FROM PUBLIC;`),
      );
      assert.match(
        rlsSql,
        new RegExp(`GRANT EXECUTE ON FUNCTION ${fn.name.replace(".", "\\.")}\\([^)]*\\) TO authenticated;`),
      );
    }
  });

  it("preserves current_version_id ownership validation on documents INSERT and UPDATE", () => {
    const policies = extractPolicies(rlsSql);
    const docInsert = policies.find((p) => p.name === "documents_insert_own");
    const docUpdate = policies.find((p) => p.name === "documents_update_own");

    assert.ok(docInsert, "documents_insert_own policy must exist");
    assert.ok(docUpdate, "documents_update_own policy must exist");

    for (const policy of [docInsert, docUpdate]) {
      assert.match(
        policy.body,
        /current_version_id IS NULL\s+OR public\.user_owns_document_version\(current_version_id,\s*id\)/,
      );
    }
  });

  it("uses idempotent DDL so the migration is safe to rerun", () => {
    const policies = extractPolicies(rlsSql);
    for (const policy of policies) {
      assert.match(
        rlsSql,
        new RegExp(`DROP POLICY IF EXISTS "${policy.name}" ON ${policy.table.replace(".", "\\.")};`),
        `Expected DROP POLICY IF EXISTS before creating "${policy.name}"`,
      );
    }
  });

  it("models non-recursive cross-user policy evaluation across documents, versions, chunks, and conversations", () => {
    const alice = "user-alice";
    const bob = "user-bob";

    const documents = [
      { id: "doc-a", user_id: alice, current_version_id: "ver-a1" as string | null },
      { id: "doc-b", user_id: bob, current_version_id: "ver-b1" as string | null },
    ];
    const versions = [
      { id: "ver-a1", document_id: "doc-a", user_id: alice },
      { id: "ver-b1", document_id: "doc-b", user_id: bob },
    ];
    const conversations = [
      { id: "conv-a", user_id: alice, document_id: "doc-a" as string | null },
      { id: "conv-b", user_id: bob, document_id: "doc-b" as string | null },
    ];

    const userOwnsDocument = (uid: string | null, documentId: string | null): boolean =>
      uid !== null &&
      documentId !== null &&
      documents.some((d) => d.id === documentId && d.user_id === uid);

    const userOwnsDocumentVersion = (
      uid: string | null,
      versionId: string | null,
      documentId: string | null,
    ): boolean =>
      uid !== null &&
      versionId !== null &&
      documentId !== null &&
      versions.some(
        (v) =>
          v.id === versionId &&
          v.document_id === documentId &&
          v.user_id === uid &&
          documents.some((d) => d.id === v.document_id && d.user_id === uid),
      );

    const canUpdateDocument = (
      uid: string | null,
      doc: { id: string; user_id: string; current_version_id: string | null },
    ): boolean =>
      uid === doc.user_id &&
      (doc.current_version_id === null ||
        userOwnsDocumentVersion(uid, doc.current_version_id, doc.id));

    const canInsertChunk = (
      uid: string | null,
      chunk: { user_id: string; document_id: string; document_version_id: string },
    ): boolean =>
      uid === chunk.user_id &&
      userOwnsDocumentVersion(uid, chunk.document_version_id, chunk.document_id);

    const canInsertConversation = (
      uid: string | null,
      conv: { user_id: string; document_id: string | null },
    ): boolean =>
      uid === conv.user_id &&
      (conv.document_id === null || userOwnsDocument(uid, conv.document_id));

    // Alice can update her own document with her own version
    assert.equal(canUpdateDocument(alice, { id: "doc-a", user_id: alice, current_version_id: "ver-a1" }), true);
    // Alice cannot link Bob's version onto her document
    assert.equal(canUpdateDocument(alice, { id: "doc-a", user_id: alice, current_version_id: "ver-b1" }), false);
    // Alice cannot insert a chunk into her document referencing Bob's version
    assert.equal(canInsertChunk(alice, { user_id: alice, document_id: "doc-a", document_version_id: "ver-b1" }), false);
    // Alice can insert a chunk into her own document & version
    assert.equal(canInsertChunk(alice, { user_id: alice, document_id: "doc-a", document_version_id: "ver-a1" }), true);
    // Alice cannot create a conversation referencing Bob's document
    assert.equal(canInsertConversation(alice, { user_id: alice, document_id: "doc-b" }), false);
    // Unauthenticated user (null) is denied everywhere
    assert.equal(canUpdateDocument(null, { id: "doc-a", user_id: alice, current_version_id: null }), false);
    assert.equal(conversations.filter((c) => c.user_id === alice).length, 1);
  });
});
