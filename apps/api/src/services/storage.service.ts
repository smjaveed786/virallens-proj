import { env } from "../config/env.js";
import { getSupabaseAdminClient } from "../config/supabase.js";
import { AppError } from "../utils/appError.js";

export interface UploadPdfObjectInput {
  storagePath: string;
  buffer: Buffer;
  contentType: "application/pdf";
}

export interface StorageService {
  uploadPdf(input: UploadPdfObjectInput): Promise<void>;
  removeObject(storagePath: string): Promise<void>;
}

export class SupabaseStorageService implements StorageService {
  private readonly bucket: string;

  constructor(bucket: string = env.SUPABASE_STORAGE_BUCKET) {
    this.bucket = bucket;
  }

  async uploadPdf(input: UploadPdfObjectInput): Promise<void> {
    const supabase = getSupabaseAdminClient();
    const { error } = await supabase.storage
      .from(this.bucket)
      .upload(input.storagePath, input.buffer, {
        contentType: input.contentType,
        upsert: false,
      });

    if (error) {
      throw new AppError(
        502,
        "STORAGE_UPLOAD_FAILED",
        "Failed to upload PDF to private storage",
        error.message,
      );
    }
  }

  async removeObject(storagePath: string): Promise<void> {
    const supabase = getSupabaseAdminClient();
    const { error } = await supabase.storage
      .from(this.bucket)
      .remove([storagePath]);

    if (error) {
      throw new AppError(
        502,
        "STORAGE_CLEANUP_FAILED",
        "Failed to remove storage object during cleanup",
        error.message,
      );
    }
  }
}

export const defaultStorageService: StorageService =
  new SupabaseStorageService();
