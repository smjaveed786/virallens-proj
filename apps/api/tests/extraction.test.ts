import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import type {
  CreateDocumentRecordInput,
  CreateDocumentVersionRecordInput,
  DocumentsRepository,
} from "../src/repositories/documents.repository.js";
import { createDocumentsService } from "../src/services/documents.service.js";
import {
  PdfJsExtractionService,
  type PdfExtractionService,
} from "../src/services/pdfExtraction.service.js";
import type {
  StorageService,
  UploadPdfObjectInput,
} from "../src/services/storage.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  DocumentChunkRecord,
  DocumentExtractionResult,
  DocumentRecord,
  DocumentVersionRecord,
} from "../src/types/documents.js";
import { AppError } from "../src/utils/appError.js";

/**
 * Generates a syntactically valid multi-page PDF buffer with exact cross-reference offsets.
 * Each entry in `pageTexts` corresponds to one PDF page (empty string creates a blank/image-only page).
 */
function buildPdfBuffer(
  pageTexts: string[],
  options: { encrypted?: boolean } = {},
): Buffer {
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  // Object 1: Catalog, Object 2: Pages, Object 3: Helvetica Font
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(""); // placeholder for object 2
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  );

  let nextId = 4;
  for (const text of pageTexts) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjectIds.push(pageId);

    const escaped = text
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
    const streamBody = escaped
      ? `BT /F1 12 Tf 20 150 Td (${escaped}) Tj ET`
      : "q Q";

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "ascii")} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    );
  }

  let encryptId: number | null = null;
  if (options.encrypted) {
    encryptId = nextId++;
    const zeroHash = "00".repeat(32);
    objects.push(
      `${encryptId} 0 obj\n<< /Filter /Standard /V 1 /R 2 /O <${zeroHash}> /U <${zeroHash}> /P -4 >>\nendobj\n`,
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] /Count ${pageObjectIds.length} >>\nendobj\n`;

  let output = "%PDF-1.4\n";
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(output, "ascii"));
    output += obj;
  }

  const xrefOffset = Buffer.byteLength(output, "ascii");
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    output += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  const idHex = "0123456789abcdef0123456789abcdef";
  const encryptRef = encryptId ? ` /Encrypt ${encryptId} 0 R` : "";
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryptRef} /ID [<${idHex}> <${idHex}>] >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(output, "ascii");
}

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(
  options: Omit<CreateAppOptions, "enableRequestLogging"> = {},
): Promise<TestServer> {
  const app = createApp({
    enableRequestLogging: false,
    enableRateLimiting: false,
    ...options,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });

  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function createInMemoryHarness() {
  const objects = new Map<string, UploadPdfObjectInput>();
  const documents = new Map<string, DocumentRecord>();
  const versions = new Map<string, DocumentVersionRecord>();
  const statusHistory: Array<{
    documentId: string;
    versionId: string;
    status: string;
    pageCount?: number | null;
    errorMessage?: string | null;
  }> = [];

  const storageService: StorageService = {
    async uploadPdf(input) {
      objects.set(input.storagePath, input);
    },
    async downloadObject(storagePath) {
      const obj = objects.get(storagePath);
      if (!obj) {
        throw new AppError(
          404,
          "STORAGE_OBJECT_NOT_FOUND",
          "Stored PDF object was not found",
        );
      }
      return obj.buffer;
    },
    async removeObject(storagePath) {
      objects.delete(storagePath);
    },
    async removeObjects(paths) {
      for (const p of paths) {
        objects.delete(p);
      }
    },
    async createSignedDownloadUrl(input) {
      return {
        signedUrl: `https://storage.local.test/sign/${encodeURIComponent(input.storagePath)}`,
      };
    },
  };

  const repository: DocumentsRepository = {
    async ensureProfileExists() {
      return;
    },
    async createDocument(
      auth: AuthenticatedUser,
      input: CreateDocumentRecordInput,
    ) {
      const now = new Date().toISOString();
      const doc: DocumentRecord = {
        id: input.id,
        userId: auth.userId,
        title: input.title,
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
        storagePath: input.storagePath,
        status: "pending",
        currentVersionId: null,
        createdAt: now,
        updatedAt: now,
      };
      documents.set(doc.id, doc);
      return doc;
    },
    async createDocumentVersion(
      auth: AuthenticatedUser,
      input: CreateDocumentVersionRecordInput,
    ) {
      const now = new Date().toISOString();
      const ver: DocumentVersionRecord = {
        id: input.id,
        documentId: input.documentId,
        userId: auth.userId,
        versionNumber: input.versionNumber,
        storagePath: input.storagePath,
        fileHash: input.fileHash,
        fileSizeBytes: input.fileSizeBytes,
        pageCount: null,
        status: "pending",
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };
      versions.set(ver.id, ver);
      return ver;
    },
    async setCurrentVersion(auth, input) {
      const existing = documents.get(input.documentId);
      if (!existing || existing.userId !== auth.userId) {
        throw new AppError(404, "NOT_FOUND", "Document not found");
      }
      const updated: DocumentRecord = {
        ...existing,
        currentVersionId: input.versionId,
      };
      documents.set(updated.id, updated);
      return updated;
    },
    async listDocuments() {
      return { documents: [], total: 0 };
    },
    async findDocumentWithVersions(auth, documentId) {
      const doc = documents.get(documentId);
      if (!doc || doc.userId !== auth.userId) {
        return null;
      }
      const docVersions = Array.from(versions.values()).filter(
        (v) => v.documentId === documentId && v.userId === auth.userId,
      );
      return { document: doc, versions: docVersions };
    },
    async updateExtractionStatus(auth, input) {
      statusHistory.push({ ...input });
      const existingDoc = documents.get(input.documentId);
      if (existingDoc && existingDoc.userId === auth.userId) {
        documents.set(input.documentId, {
          ...existingDoc,
          status: input.status,
        });
      }
      const existingVer = versions.get(input.versionId);
      if (existingVer && existingVer.userId === auth.userId) {
        versions.set(input.versionId, {
          ...existingVer,
          status: input.status,
          ...(input.pageCount !== undefined
            ? { pageCount: input.pageCount }
            : {}),
          ...(input.errorMessage !== undefined
            ? { errorMessage: input.errorMessage }
            : {}),
        });
      }
    },
    async markDocumentFailed(auth, documentId) {
      const existing = documents.get(documentId);
      if (existing && existing.userId === auth.userId) {
        documents.set(documentId, { ...existing, status: "failed" });
      }
    },
    async deleteDocument(auth, documentId) {
      const existing = documents.get(documentId);
      if (existing && existing.userId === auth.userId) {
        documents.delete(documentId);
      }
    },
    async replaceVersionChunks(_auth, input) {
      return input.chunks.length;
    },
    async listVersionChunks(): Promise<{
      chunks: DocumentChunkRecord[];
      total: number;
    }> {
      return { chunks: [], total: 0 };
    },
    async listVersionChunksForEmbedding() {
      return [];
    },
    async updateVersionChunkEmbeddings() {
      return { updatedCount: 0 };
    },
  };

  return {
    objects,
    documents,
    versions,
    statusHistory,
    storageService,
    repository,
  };
}

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";

const multiUserVerifier: TokenVerifier = async (token) => {
  if (token === "token-alice") {
    return {
      userId: ALICE_ID,
      email: "alice@virallens.ai",
      fullName: "Alice",
      role: "authenticated",
    };
  }
  if (token === "token-bob") {
    return {
      userId: BOB_ID,
      email: "bob@virallens.ai",
      fullName: "Bob",
      role: "authenticated",
    };
  }
  throw new AppError(401, "INVALID_TOKEN", "Invalid token");
};

const aliceAuth: AuthenticatedUser = {
  userId: ALICE_ID,
  email: "alice@virallens.ai",
  fullName: "Alice",
  role: "authenticated",
  accessToken: "token-alice",
};

describe("PdfJsExtractionService unit verification", () => {
  const extractor = new PdfJsExtractionService();

  it("extracts text page-by-page from a valid multi-page PDF and preserves page numbers", async () => {
    const pdf = buildPdfBuffer([
      "Page one revenue summary",
      "",
      "Page three risk appendix",
    ]);

    const result = await extractor.extractPages(pdf);

    assert.equal(result.totalPages, 3);
    assert.equal(result.pages.length, 3);
    assert.deepEqual(result.pages[0], {
      pageNumber: 1,
      text: "Page one revenue summary",
      characterCount: "Page one revenue summary".length,
    });
    assert.deepEqual(result.pages[1], {
      pageNumber: 2,
      text: "",
      characterCount: 0,
    });
    assert.deepEqual(result.pages[2], {
      pageNumber: 3,
      text: "Page three risk appendix",
      characterCount: "Page three risk appendix".length,
    });
    assert.equal(
      result.totalCharacters,
      "Page one revenue summary".length + "Page three risk appendix".length,
    );
  });

  it("rejects empty 0-byte PDF buffers safely", async () => {
    await assert.rejects(
      () => extractor.extractPages(Buffer.alloc(0)),
      (err: unknown) => err instanceof AppError && err.code === "EMPTY_PDF",
    );
  });

  it("rejects malformed/corrupted PDF bytes safely", async () => {
    const malformed = Buffer.from("%PDF-1.4\n%%%corrupted_xref_and_objects", "ascii");
    await assert.rejects(
      () => extractor.extractPages(malformed),
      (err: unknown) =>
        err instanceof AppError &&
        (err.code === "INVALID_PDF_CONTENT" ||
          err.code === "PDF_EXTRACTION_FAILED"),
    );
  });

  it("rejects image-only / scanned PDFs with zero extractable text without claiming OCR", async () => {
    const imageOnlyPdf = buildPdfBuffer(["", ""]);
    await assert.rejects(
      () => extractor.extractPages(imageOnlyPdf),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "PDF_NO_EXTRACTABLE_TEXT" &&
        err.statusCode === 422,
    );
  });

  it("rejects password-protected PDFs safely", async () => {
    const encryptedPdf = buildPdfBuffer(["Secret text"], { encrypted: true });
    await assert.rejects(
      () => extractor.extractPages(encryptedPdf),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "PDF_PASSWORD_PROTECTED" &&
        err.statusCode === 422,
    );
  });

  it("enforces page count, character count, and size limits", async () => {
    const threePagePdf = buildPdfBuffer(["Alpha", "Beta", "Gamma"]);

    await assert.rejects(
      () => extractor.extractPages(threePagePdf, { maxPages: 2 }),
      (err: unknown) =>
        err instanceof AppError && err.code === "PDF_PAGE_LIMIT_EXCEEDED",
    );

    await assert.rejects(
      () => extractor.extractPages(threePagePdf, { maxTotalChars: 6 }),
      (err: unknown) =>
        err instanceof AppError && err.code === "PDF_TEXT_LIMIT_EXCEEDED",
    );

    await assert.rejects(
      () => extractor.extractPages(threePagePdf, { maxBytes: 32 }),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "FILE_TOO_LARGE" &&
        err.statusCode === 413,
    );
  });
});

describe("POST /api/documents/:id/extract integration & status lifecycle", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  async function seedDocument(
    harness: ReturnType<typeof createInMemoryHarness>,
    pdfBuffer: Buffer,
    docId = "55555555-5555-4555-8555-555555555555",
    verId = "66666666-6666-4666-8666-666666666666",
    putInStorage = true,
  ) {
    const storagePath = `${ALICE_ID}/${docId}/${verId}.pdf`;
    if (putInStorage) {
      await harness.storageService.uploadPdf({
        storagePath,
        buffer: pdfBuffer,
        contentType: "application/pdf",
      });
    }
    await harness.repository.createDocument(aliceAuth, {
      id: docId,
      title: "Test Doc",
      fileName: "test.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: pdfBuffer.byteLength,
      storagePath,
    });
    await harness.repository.createDocumentVersion(aliceAuth, {
      id: verId,
      documentId: docId,
      versionNumber: 1,
      storagePath,
      fileHash: "hash",
      fileSizeBytes: pdfBuffer.byteLength,
    });
    await harness.repository.setCurrentVersion(aliceAuth, {
      documentId: docId,
      versionId: verId,
    });
    return { docId, verId, storagePath };
  }

  it("extracts multi-page PDF via private Storage, keeps status processing until embedded, and sets pageCount", async () => {
    const harness = createInMemoryHarness();
    const { docId, verId } = await seedDocument(
      harness,
      buildPdfBuffer(["First page content", "Second page content"]),
    );

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
      }),
    });
    servers.push(server);

    const res = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      success: boolean;
      data: DocumentExtractionResult;
    };
    assert.equal(body.success, true);
    assert.equal(body.data.documentId, docId);
    assert.equal(body.data.versionId, verId);
    assert.equal(body.data.status, "processing");
    assert.equal(body.data.extraction.totalPages, 2);
    assert.equal(body.data.extraction.pages[0]?.pageNumber, 1);
    assert.equal(body.data.extraction.pages[0]?.text, "First page content");
    assert.equal(body.data.extraction.pages[1]?.pageNumber, 2);
    assert.equal(body.data.extraction.pages[1]?.text, "Second page content");
    assert.equal("storagePath" in body.data, false);
    assert.equal("signedUrl" in body.data, false);

    assert.equal(harness.documents.get(docId)?.status, "processing");
    assert.equal(harness.versions.get(verId)?.status, "processing");
    assert.equal(harness.versions.get(verId)?.pageCount, 2);
    assert.deepEqual(
      harness.statusHistory.map((h) => h.status),
      ["processing", "processing"],
    );
  });

  it("blocks unauthenticated and cross-user extraction requests", async () => {
    const harness = createInMemoryHarness();
    const { docId } = await seedDocument(
      harness,
      buildPdfBuffer(["Private page"]),
    );

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
      }),
    });
    servers.push(server);

    const unauth = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      { method: "POST" },
    );
    assert.equal(unauth.status, 401);

    const badId = await fetch(
      `${server.baseUrl}/api/documents/not-a-uuid/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(badId.status, 400);

    const bobAttempt = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-bob" },
      },
    );
    assert.equal(bobAttempt.status, 404);
    assert.equal(harness.statusHistory.length, 0);
  });

  it("reverts status from processing to failed when Storage object is missing or extraction times out", async () => {
    const harness = createInMemoryHarness();
    const { docId, verId } = await seedDocument(
      harness,
      buildPdfBuffer(["Never stored"]),
      "77777777-7777-4777-8777-777777777777",
      "88888888-8888-4888-8888-888888888888",
      false, // omit from storage
    );

    const slowExtractor: PdfExtractionService = {
      async extractPages() {
        throw new AppError(
          504,
          "PDF_EXTRACTION_TIMEOUT",
          "PDF text extraction exceeded timeout",
        );
      },
    };

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        pdfExtractionService: slowExtractor,
      }),
    });
    servers.push(server);

    // 1. Missing Storage object -> 404, status transitions processing -> failed
    const missingRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(missingRes.status, 404);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");
    assert.ok(harness.versions.get(verId)?.errorMessage);
    assert.deepEqual(
      harness.statusHistory.map((h) => h.status),
      ["processing", "failed"],
    );

    // 2. Timeout during extraction -> 504, status transitions processing -> failed
    const { docId: doc2Id, verId: ver2Id } = await seedDocument(
      harness,
      buildPdfBuffer(["Slow PDF"]),
      "99999999-9999-4999-8999-999999999999",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      true,
    );

    const timeoutRes = await fetch(
      `${server.baseUrl}/api/documents/${doc2Id}/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(timeoutRes.status, 504);
    assert.equal(harness.documents.get(doc2Id)?.status, "failed");
    assert.equal(harness.versions.get(ver2Id)?.status, "failed");
  });
});
