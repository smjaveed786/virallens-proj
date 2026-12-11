import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatDocumentDate,
  formatFileSize,
  MAX_PDF_UPLOAD_BYTES,
  validatePdfFile,
} from "@/lib/formatters";

describe("Document upload & formatting helpers", () => {
  it("accepts valid non-empty PDF files up to 10 MB", () => {
    const valid = new File(["%PDF-1.4\nhello"], "report.pdf", {
      type: "application/pdf",
    });
    assert.equal(validatePdfFile(valid), null);
  });

  it("rejects non-PDF files, empty files, and oversized files above 10 MB", () => {
    const textFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    assert.match(validatePdfFile(textFile) ?? "", /Only PDF files/);

    const spoofedMime = new File(["hello"], "fake.pdf", {
      type: "image/png",
    });
    assert.match(validatePdfFile(spoofedMime) ?? "", /Only PDF files/);

    const emptyPdf = new File([], "empty.pdf", { type: "application/pdf" });
    assert.match(validatePdfFile(emptyPdf) ?? "", /empty/);

    const oversizedPdf = new File(
      [new Uint8Array(MAX_PDF_UPLOAD_BYTES + 1)],
      "huge.pdf",
      { type: "application/pdf" },
    );
    assert.match(validatePdfFile(oversizedPdf) ?? "", /10 MB/);
  });

  it("formats byte sizes and document dates consistently", () => {
    assert.equal(formatFileSize(512), "512 B");
    assert.equal(formatFileSize(2048), "2.0 KB");
    assert.equal(formatFileSize(2 * 1024 * 1024), "2.00 MB");
    assert.equal(formatDocumentDate("invalid-date"), "Unknown date");
    assert.match(formatDocumentDate("2026-12-11T10:00:00.000Z"), /Dec/);
  });
});
