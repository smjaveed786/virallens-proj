-- Phase 5, Step 2: Enable pgvector and prepare public.document_chunks for 1536-dim embeddings
-- Model target: OpenAI text-embedding-3-small (1536 dimensions)
-- Note: Existing RLS policies on public.document_chunks remain unchanged.

-- 1. Enable pgvector in the extensions schema
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- 2. Add nullable embedding and metadata columns (preserves all existing rows)
ALTER TABLE public.document_chunks
  ADD COLUMN IF NOT EXISTS embedding extensions.vector(1536),
  ADD COLUMN IF NOT EXISTS embedding_model text,
  ADD COLUMN IF NOT EXISTS embedded_at timestamptz;

-- 3. Enforce consistency between embedding vector and its metadata while allowing
--    unembedded rows (all three NULL) from Phase 4 chunking.
ALTER TABLE public.document_chunks
  DROP CONSTRAINT IF EXISTS chk_document_chunks_embedding_consistency;

ALTER TABLE public.document_chunks
  ADD CONSTRAINT chk_document_chunks_embedding_consistency
  CHECK (
    (
      embedding IS NULL
      AND embedding_model IS NULL
      AND embedded_at IS NULL
    )
    OR
    (
      embedding IS NOT NULL
      AND embedding_model IS NOT NULL
      AND char_length(trim(embedding_model)) > 0
      AND embedded_at IS NOT NULL
    )
  );

-- 4. Create HNSW cosine-distance index for fast similarity search
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding_hnsw
  ON public.document_chunks
  USING hnsw (embedding extensions.vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
