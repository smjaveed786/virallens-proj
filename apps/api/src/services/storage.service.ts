import { env } from "../config/env.js";
import { getSupabaseAdminClient } from "../config/supabase.js";
import { AppError } from "../utils/appError.js";

export interface UploadPdfObjectInput {
  storagePath: string;
  buffer: Buffer;
  contentType: "application/pdf";
}

export interface CreateSignedDownloadUrlInput {
  storagePath: string;
  expiresInSeconds: number;
  downloadFileName?: string;
}

export interface StorageService {
  uploadPdf(input: UploadPdfObjectInput): Promise<void>;
  downloadObject(storagePath: string): Promise<Buffer>;
  removeObject(storagePath: string): Promise<void>;
  removeObjects(storagePaths: string[]): Promise<void>;
  createSignedDownloadUrl(
    input: CreateSignedDownloadUrlInput,
  ): Promise<{ signedUrl: string }>;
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

  async downloadObject(storagePath: string): Promise<Buffer> {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase.storage
      .from(this.bucket)
      .download(storagePath);

    if (error || !data) {
      const msg = error?.message ?? "Storage object could not be retrieved";
      const isNotFound = /not\s*found|404/i.test(msg);
      throw new AppError(
        isNotFound ? 404 : 502,
        isNotFound ? "STORAGE_OBJECT_NOT_FOUND" : "STORAGE_DOWNLOAD_FAILED",
        isNotFound
          ? "Stored PDF object was not found"
          : "Failed to retrieve PDF from private storage",
      );
    }

    if (data.size > env.MAX_PDF_UPLOAD_BYTES) {
      throw new AppError(
        413,
        "FILE_TOO_LARGE",
        `Stored PDF exceeds the ${Math.floor(env.MAX_PDF_UPLOAD_BYTES / (1024 * 1024))} MB limit`,
      );
    }

    const arrayBuffer = await data.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.byteLength > env.MAX_PDF_UPLOAD_BYTES) {
      throw new AppError(
        413,
        "FILE_TOO_LARGE",
        `Stored PDF exceeds the ${Math.floor(env.MAX_PDF_UPLOAD_BYTES / (1024 * 1024))} MB limit`,
      );
    }

    return buffer;
  }

  async removeObject(storagePath: string): Promise<void> {
    await this.removeObjects([storagePath]);
  }

  async removeObjects(storagePaths: string[]): Promise<void> {
    const uniquePaths = Array.from(
      new Set(storagePaths.map((p) => p.trim()).filter(Boolean)),
    );
    if (uniquePaths.length === 0) {
      return;
    }

    const supabase = getSupabaseAdminClient();
    const { error } = await supabase.storage
      .from(this.bucket)
      .remove(uniquePaths);

    if (error) {
      throw new AppError(
        502,
        "STORAGE_DELETE_FAILED",
        "Failed to remove storage object(s)",
        error.message,
      );
    }
  }

  async createSignedDownloadUrl(
    input: CreateSignedDownloadUrlInput,
  ): Promise<{ signedUrl: string }> {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase.storage
      .from(this.bucket)
      .createSignedUrl(
        input.storagePath,
        input.expiresInSeconds,
        input.downloadFileName ? { download: input.downloadFileName } : undefined,
      );

    if (error || !data?.signedUrl) {
      throw new AppError(
        502,
        "STORAGE_SIGNED_URL_FAILED",
        "Failed to generate signed download URL",
        error?.message,
      );
    }

    return { signedUrl: data.signedUrl };
  }
}

export const defaultStorageService: StorageService =
  new SupabaseStorageService();
