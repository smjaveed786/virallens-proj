-- Phase 2: Row Level Security (RLS) & Ownership Policies
-- All user data tables enforce strict authenticated user ownership via auth.uid().
-- Cross-table ownership checks use SECURITY DEFINER helpers with fixed search_path
-- so policies never trigger circular RLS evaluation (e.g. documents <-> document_versions).

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- Non-recursive ownership helper functions
-- =============================================================================

CREATE OR REPLACE FUNCTION public.user_owns_document(p_document_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_document_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE d.id = p_document_id
        AND d.user_id = auth.uid()
    );
$$;

CREATE OR REPLACE FUNCTION public.user_owns_document_version(
  p_version_id uuid,
  p_document_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_version_id IS NOT NULL
    AND p_document_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.document_versions dv
      JOIN public.documents d ON d.id = dv.document_id
      WHERE dv.id = p_version_id
        AND dv.document_id = p_document_id
        AND dv.user_id = auth.uid()
        AND d.user_id = auth.uid()
    );
$$;

CREATE OR REPLACE FUNCTION public.user_owns_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_conversation_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = p_conversation_id
        AND c.user_id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.user_owns_document(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_owns_document_version(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_owns_conversation(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.user_owns_document(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_owns_document_version(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_owns_conversation(uuid) TO authenticated;

-- =============================================================================
-- Profiles: users can view, insert, and update only their own profile
-- =============================================================================

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

-- =============================================================================
-- Documents: strict ownership by user_id + current_version_id validation
-- =============================================================================

DROP POLICY IF EXISTS "documents_select_own" ON public.documents;
CREATE POLICY "documents_select_own"
  ON public.documents
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "documents_insert_own" ON public.documents;
CREATE POLICY "documents_insert_own"
  ON public.documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND (
      current_version_id IS NULL
      OR public.user_owns_document_version(current_version_id, id)
    )
  );

DROP POLICY IF EXISTS "documents_update_own" ON public.documents;
CREATE POLICY "documents_update_own"
  ON public.documents
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND (
      current_version_id IS NULL
      OR public.user_owns_document_version(current_version_id, id)
    )
  );

DROP POLICY IF EXISTS "documents_delete_own" ON public.documents;
CREATE POLICY "documents_delete_own"
  ON public.documents
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- =============================================================================
-- Document versions: user_id ownership + parent document ownership
-- =============================================================================

DROP POLICY IF EXISTS "document_versions_select_own" ON public.document_versions;
CREATE POLICY "document_versions_select_own"
  ON public.document_versions
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document(document_id)
  );

DROP POLICY IF EXISTS "document_versions_insert_own" ON public.document_versions;
CREATE POLICY "document_versions_insert_own"
  ON public.document_versions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document(document_id)
  );

DROP POLICY IF EXISTS "document_versions_update_own" ON public.document_versions;
CREATE POLICY "document_versions_update_own"
  ON public.document_versions
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document(document_id)
  )
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document(document_id)
  );

DROP POLICY IF EXISTS "document_versions_delete_own" ON public.document_versions;
CREATE POLICY "document_versions_delete_own"
  ON public.document_versions
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document(document_id)
  );

-- =============================================================================
-- Document chunks: user_id ownership + parent document & version ownership
-- =============================================================================

DROP POLICY IF EXISTS "document_chunks_select_own" ON public.document_chunks;
CREATE POLICY "document_chunks_select_own"
  ON public.document_chunks
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document_version(document_version_id, document_id)
  );

DROP POLICY IF EXISTS "document_chunks_insert_own" ON public.document_chunks;
CREATE POLICY "document_chunks_insert_own"
  ON public.document_chunks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document_version(document_version_id, document_id)
  );

DROP POLICY IF EXISTS "document_chunks_update_own" ON public.document_chunks;
CREATE POLICY "document_chunks_update_own"
  ON public.document_chunks
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document_version(document_version_id, document_id)
  )
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document_version(document_version_id, document_id)
  );

DROP POLICY IF EXISTS "document_chunks_delete_own" ON public.document_chunks;
CREATE POLICY "document_chunks_delete_own"
  ON public.document_chunks
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_document_version(document_version_id, document_id)
  );

-- =============================================================================
-- Conversations: user_id ownership + optional document ownership
-- =============================================================================

DROP POLICY IF EXISTS "conversations_select_own" ON public.conversations;
CREATE POLICY "conversations_select_own"
  ON public.conversations
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "conversations_insert_own" ON public.conversations;
CREATE POLICY "conversations_insert_own"
  ON public.conversations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND (
      document_id IS NULL
      OR public.user_owns_document(document_id)
    )
  );

DROP POLICY IF EXISTS "conversations_update_own" ON public.conversations;
CREATE POLICY "conversations_update_own"
  ON public.conversations
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND (
      document_id IS NULL
      OR public.user_owns_document(document_id)
    )
  );

DROP POLICY IF EXISTS "conversations_delete_own" ON public.conversations;
CREATE POLICY "conversations_delete_own"
  ON public.conversations
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- =============================================================================
-- Messages: user_id ownership + parent conversation ownership
-- =============================================================================

DROP POLICY IF EXISTS "messages_select_own" ON public.messages;
CREATE POLICY "messages_select_own"
  ON public.messages
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_conversation(conversation_id)
  );

DROP POLICY IF EXISTS "messages_insert_own" ON public.messages;
CREATE POLICY "messages_insert_own"
  ON public.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_conversation(conversation_id)
  );

DROP POLICY IF EXISTS "messages_update_own" ON public.messages;
CREATE POLICY "messages_update_own"
  ON public.messages
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_conversation(conversation_id)
  )
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_conversation(conversation_id)
  );

DROP POLICY IF EXISTS "messages_delete_own" ON public.messages;
CREATE POLICY "messages_delete_own"
  ON public.messages
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND public.user_owns_conversation(conversation_id)
  );
