import multer from "multer";
import { env } from "../config/env.js";
import { AppError } from "../utils/appError.js";

export function createPdfUploadMiddleware(
  maxBytes: number = env.MAX_PDF_UPLOAD_BYTES,
) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 1,
      fields: 10,
    },
    fileFilter(_req, file, callback) {
      if (file.mimetype.trim().toLowerCase() !== "application/pdf") {
        callback(
          new AppError(
            400,
            "INVALID_FILE_TYPE",
            "Only application/pdf files are allowed",
          ),
        );
        return;
      }

      callback(null, true);
    },
  });

  return upload.single("file");
}

export const uploadSinglePdf = createPdfUploadMiddleware();
