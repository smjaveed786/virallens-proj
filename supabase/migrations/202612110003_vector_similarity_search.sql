-- Phase 5, Step 4: Secure pgvector cosine similarity search RPC
-- Executes as SECURITY INVOKER so PostgreSQL RLS policies on documents,
-- document_versions, and document_chunks remain strictly enforced for auth.uid().

CREATE OR REPLACE FUNCTION public.match_document_chunks(
  p_query_embedding extensions.vector(1536),
  p_match_count integer DEFAULT 5,
  p_document_id uuid DEFAULT NULL,
  p_version_id uuid DEFAULT NULL,
  p_embedding_model text DEFAULT 'gemini-embedding-001'
)
RETURNS TABLE (
  chunk_id uuid,
  document_id uuid,
  document_version_id uuid,
  document_title text,
  file_name text,
  chunk_index integer,
  page_number integer,
  content text,
  embedding_model text,
  similarity double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
  SELECT
    dc.id AS chunk_id,
    dc.document_id,
    dc.document_version_id,
    d.title AS document_title,
    d.file_name,
    dc.chunk_index,
    dc.page_number,
    dc.content,
    dc.embedding_model,
    (1.0 - (dc.embedding OPERATOR(extensions.<=>) p_query_embedding))::double precision AS similarity
  FROM public.document_chunks dc
  INNER JOIN public.documents d
    ON d.id = dc.document_id
  INNER JOIN public.document_versions dv
    ON dv.id = dc.document_version_id
   AND dv.document_id = dc.document_id
  WHERE auth.uid() IS NOT NULL
    AND p_query_embedding IS NOT NULL
    AND dc.user_id = auth.uid()
    AND d.user_id = auth.uid()
    AND dv.user_id = auth.uid()
    AND dc.embedding IS NOT NULL
    AND (
      p_embedding_model IS NULL
      OR dc.embedding_model = p_embedding_model
    )
    AND (
      p_document_id IS NULL
      OR dc.document_id = p_document_id
    )
    AND (
      (
        p_version_id IS NULL
        AND d.current_version_id IS NOT NULL
        AND dc.document_version_id = d.current_version_id
      )
      OR
      (
        p_version_id IS NOT NULL
        AND dc.document_version_id = p_version_id
      )
    )
  ORDER BY dc.embedding OPERATOR(extensions.<=>) p_query_embedding ASC
  LIMIT LEAST(GREATEST(COALESCE(p_match_count, 5), 1), 20);
$$;

REVOKE ALL ON FUNCTION public.match_document_chunks(
  extensions.vector(1536),
  integer,
  uuid,
  uuid,
  text
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.match_document_chunks(
  extensions.vector(1536),
  integer,
  uuid,
  uuid,
  text
) FROM anon;

GRANT EXECUTE ON FUNCTION public.match_document_chunks(
  extensions.vector(1536),
  integer,
  uuid,
  uuid,
  text
) TO authenticated;
