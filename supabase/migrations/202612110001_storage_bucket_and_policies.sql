-- Phase 3, Step 1: Private PDF Storage Bucket & Ownership RLS Policies
-- Note: Supabase enables RLS on storage.objects by default; do not run
-- ALTER TABLE storage.objects here, as the SQL Editor role does not own storage.objects.

-- 1. Create or update the private PDF storage bucket (10 MB limit, PDF only)
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'virallens-documents',
  'virallens-documents',
  false,
  10485760, -- 10 MB (10 * 1024 * 1024 bytes)
  ARRAY['application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Storage RLS policies on storage.objects for authenticated users
-- Objects must live under <auth.uid()>/... inside the virallens-documents bucket.

DROP POLICY IF EXISTS "virallens_documents_select_own" ON storage.objects;
CREATE POLICY "virallens_documents_select_own"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'virallens-documents'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

DROP POLICY IF EXISTS "virallens_documents_insert_own" ON storage.objects;
CREATE POLICY "virallens_documents_insert_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'virallens-documents'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

DROP POLICY IF EXISTS "virallens_documents_update_own" ON storage.objects;
CREATE POLICY "virallens_documents_update_own"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'virallens-documents'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'virallens-documents'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

DROP POLICY IF EXISTS "virallens_documents_delete_own" ON storage.objects;
CREATE POLICY "virallens_documents_delete_own"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'virallens-documents'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
