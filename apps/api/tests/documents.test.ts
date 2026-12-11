import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import type {
  CreateDocumentRecordInput,
  CreateDocumentVersionRecordInput,
  DocumentsRepository,
} from "../src/repositories/documents.repository.js";
import { createDocumentsService } from "../src/services/documents.service.js";
import type {
  CreateSignedDownloadUrlInput,
  StorageService,
  UploadPdfObjectInput,
} from "../src/services/storage.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  DocumentChunkRecord,
  DocumentDownloadResult,
  DocumentListItem,
  DocumentRecord,
  DocumentVersionRecord,
  ListDocumentsResult,
  UploadDocumentResponseDto,
} from "../src/types/documents.js";
import { AppError } from "../src/utils/appError.js";
import { validatePdfUpload } from "../src/utils/pdfValidation.js";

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

function createInMemoryStorage(): {
  service: StorageService;
  objects: Map<string, UploadPdfObjectInput>;
  removedPaths: string[];
  signedUrlCalls: CreateSignedDownloadUrlInput[];
} {
  const objects = new Map<string, UploadPdfObjectInput>();
  const removedPaths: string[] = [];
  const signedUrlCalls: CreateSignedDownloadUrlInput[] = [];

  return {
    objects,
    removedPaths,
    signedUrlCalls,
    service: {
      async uploadPdf(input) {
        if (objects.has(input.storagePath)) {
          throw new AppError(409, "STORAGE_CONFLICT", "Object already exists");
        }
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
        removedPaths.push(storagePath);
        objects.delete(storagePath);
      },
      async removeObjects(storagePaths) {
        for (const storagePath of storagePaths) {
          removedPaths.push(storagePath);
          objects.delete(storagePath);
        }
      },
      async createSignedDownloadUrl(input) {
        signedUrlCalls.push(input);
        return {
          signedUrl: `https://storage.local.test/sign/virallens-documents/${encodeURIComponent(
            input.storagePath,
          )}?token=signed-ttl-${input.expiresInSeconds}`,
        };
      },
    },
  };
}

function createInMemoryDocumentsRepository(): {
  repository: DocumentsRepository;
  documents: Map<string, DocumentRecord>;
  versions: Map<string, DocumentVersionRecord>;
  deletedDocumentIds: string[];
} {
  const documents = new Map<string, DocumentRecord>();
  const versions = new Map<string, DocumentVersionRecord>();
  const deletedDocumentIds: string[] = [];

  return {
    documents,
    versions,
    deletedDocumentIds,
    repository: {
      async ensureProfileExists() {
        return;
      },
      async createDocument(
        auth: AuthenticatedUser,
        input: CreateDocumentRecordInput,
      ) {
        const now = new Date(
          Date.now() + documents.size * 1000,
        ).toISOString();
        const record: DocumentRecord = {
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
        documents.set(record.id, record);
        return record;
      },
      async createDocumentVersion(
        auth: AuthenticatedUser,
        input: CreateDocumentVersionRecordInput,
      ) {
        const now = new Date().toISOString();
        const version: DocumentVersionRecord = {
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
        versions.set(version.id, version);
        return version;
      },
      async setCurrentVersion(
        auth: AuthenticatedUser,
        input: { documentId: string; versionId: string },
      ) {
        const existing = documents.get(input.documentId);
        if (!existing || existing.userId !== auth.userId) {
          throw new AppError(404, "NOT_FOUND", "Document not found");
        }
        const updated: DocumentRecord = {
          ...existing,
          currentVersionId: input.versionId,
          updatedAt: new Date().toISOString(),
        };
        documents.set(updated.id, updated);
        return updated;
      },
      async listDocuments(auth, input) {
        const owned = Array.from(documents.values())
          .filter((doc) => doc.userId === auth.userId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

        const start = (input.page - 1) * input.limit;
        const paged = owned.slice(start, start + input.limit);

        const items: DocumentListItem[] = paged.map((doc) => {
          const currentVer = doc.currentVersionId
            ? versions.get(doc.currentVersionId)
            : undefined;
          return {
            id: doc.id,
            title: doc.title,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            fileSizeBytes: doc.fileSizeBytes,
            status: doc.status,
            createdAt: doc.createdAt,
            updatedAt: doc.updatedAt,
            currentVersion: currentVer
              ? {
                  id: currentVer.id,
                  versionNumber: currentVer.versionNumber,
                  fileSizeBytes: currentVer.fileSizeBytes,
                  pageCount: currentVer.pageCount,
                  status: currentVer.status,
                  createdAt: currentVer.createdAt,
                }
              : null,
          };
        });

        return { documents: items, total: owned.length };
      },
      async findDocumentWithVersions(auth, documentId) {
        const doc = documents.get(documentId);
        if (!doc || doc.userId !== auth.userId) {
          return null;
        }
        const docVersions = Array.from(versions.values())
          .filter((v) => v.documentId === documentId && v.userId === auth.userId)
          .sort((a, b) => b.versionNumber - a.versionNumber);

        return { document: doc, versions: docVersions };
      },
      async markDocumentFailed(auth, documentId) {
        const existing = documents.get(documentId);
        if (existing && existing.userId === auth.userId) {
          documents.set(documentId, { ...existing, status: "failed" });
        }
      },
      async updateExtractionStatus(auth, input) {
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
      async deleteDocument(auth: AuthenticatedUser, documentId: string) {
        const existing = documents.get(documentId);
        if (existing && existing.userId === auth.userId) {
          deletedDocumentIds.push(documentId);
          documents.delete(documentId);
          for (const [verId, ver] of versions.entries()) {
            if (ver.documentId === documentId) {
              versions.delete(verId);
            }
          }
        }
      },
      async replaceVersionChunks() {
        return 0;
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
    },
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
  throw new AppError(
    401,
    "INVALID_TOKEN",
    "Invalid or expired authentication token",
  );
};

const VALID_PDF_BUFFER = Buffer.from(
  "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
  "ascii",
);

async function uploadPdfViaHttp(
  baseUrl: string,
  token: string,
  fileName = "sample.pdf",
  title?: string,
) {
  const form = new FormData();
  if (title) {
    form.append("title", title);
  }
  form.append(
    "file",
    new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
    fileName,
  );

  const response = await fetch(`${baseUrl}/api/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });

  const body = (await response.json()) as {
    success: boolean;
    data: UploadDocumentResponseDto;
  };

  return { response, body };
}

describe("POST /api/documents secure PDF upload", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("rejects unauthenticated upload requests with 401 before processing upload", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const form = new FormData();
    form.append(
      "file",
      new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
      "test.pdf",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "UNAUTHORIZED");
    assert.equal(storage.objects.size, 0);
    assert.equal(repo.documents.size, 0);
  });

  it("rejects uploads with an invalid JWT with 401", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const form = new FormData();
    form.append(
      "file",
      new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
      "test.pdf",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer invalid.jwt" },
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 401);
    assert.equal(body.error.code, "INVALID_TOKEN");
    assert.equal(storage.objects.size, 0);
  });

  it("rejects requests missing the file form field with 400", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: new FormData(),
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 400);
    assert.equal(body.error.code, "MISSING_FILE");
  });

  it("rejects non-PDF MIME types with 400 INVALID_FILE_TYPE", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const form = new FormData();
    form.append(
      "file",
      new Blob(["plain text"], { type: "text/plain" }),
      "notes.txt",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 400);
    assert.equal(body.error.code, "INVALID_FILE_TYPE");
    assert.equal(storage.objects.size, 0);
  });

  it("rejects spoofed application/pdf uploads without %PDF- magic bytes", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const form = new FormData();
    form.append(
      "file",
      new Blob(["<html><script>alert(1)</script></html>"], {
        type: "application/pdf",
      }),
      "fake.pdf",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 400);
    assert.equal(body.error.code, "INVALID_PDF_SIGNATURE");
    assert.equal(storage.objects.size, 0);
    assert.equal(repo.documents.size, 0);
  });

  it("rejects empty 0-byte PDF files with 400 EMPTY_FILE", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const form = new FormData();
    form.append(
      "file",
      new Blob([], { type: "application/pdf" }),
      "empty.pdf",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 400);
    assert.equal(body.error.code, "EMPTY_FILE");
  });

  it("rejects PDF files larger than 10 MB with 413 FILE_TOO_LARGE", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const oversizedBuffer = Buffer.alloc(10 * 1024 * 1024 + 1, 0x20);
    Buffer.from("%PDF-1.7\n").copy(oversizedBuffer, 0);

    const form = new FormData();
    form.append(
      "file",
      new Blob([oversizedBuffer], { type: "application/pdf" }),
      "too-big.pdf",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 413);
    assert.equal(body.error.code, "FILE_TOO_LARGE");
    assert.equal(storage.objects.size, 0);
    assert.equal(repo.documents.size, 0);

    assert.throws(
      () =>
        validatePdfUpload({
          originalName: "too-big.pdf",
          mimeType: "application/pdf",
          sizeBytes: oversizedBuffer.byteLength,
          buffer: oversizedBuffer,
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 413,
    );
  });

  it("uploads valid PDF, stores at {userId}/{documentId}/{versionId}.pdf, handles duplicates, and returns no public URLs", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const expectedHash = createHash("sha256")
      .update(VALID_PDF_BUFFER)
      .digest("hex");

    const { response: res1, body: body1 } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-alice",
      "../../quarterly?.pdf",
      "Q4 Report",
    );
    assert.equal(res1.status, 201);

    const expectedPath1 = `${ALICE_ID}/${body1.data.document.id}/${body1.data.version.id}.pdf`;
    const storedDoc1 = repo.documents.get(body1.data.document.id);
    const storedVer1 = repo.versions.get(body1.data.version.id);

    assert.equal(body1.success, true);
    assert.equal(storedDoc1?.userId, ALICE_ID);
    assert.equal(storedDoc1?.storagePath, expectedPath1);
    assert.equal(storedVer1?.fileHash, expectedHash);
    assert.equal(body1.data.document.title, "Q4 Report");
    assert.equal(body1.data.document.fileName, "quarterly_.pdf");
    assert.equal(body1.data.document.mimeType, "application/pdf");
    assert.equal(body1.data.document.fileSizeBytes, VALID_PDF_BUFFER.byteLength);
    assert.equal(body1.data.document.currentVersionId, body1.data.version.id);
    assert.equal(body1.data.version.versionNumber, 1);
    assert.equal(storage.objects.has(expectedPath1), true);
    assert.equal("userId" in body1.data.document, false);
    assert.equal("storagePath" in body1.data.document, false);
    assert.equal("publicUrl" in body1.data.document, false);
    assert.equal("userId" in body1.data.version, false);
    assert.equal("storagePath" in body1.data.version, false);
    assert.equal("fileHash" in body1.data.version, false);
    assert.equal("errorMessage" in body1.data.version, false);

    const { response: res2, body: body2 } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-alice",
      "../../quarterly?.pdf",
    );
    assert.equal(res2.status, 201);
    const storedDoc2 = repo.documents.get(body2.data.document.id);

    assert.notEqual(body2.data.document.id, body1.data.document.id);
    assert.notEqual(storedDoc2?.storagePath, storedDoc1?.storagePath);
    assert.equal("storagePath" in body2.data.document, false);
    assert.equal("userId" in body2.data.document, false);
    assert.equal(body2.data.document.title, "quarterly_");
    assert.equal(storage.objects.size, 2);
    assert.equal(repo.documents.size, 2);
  });

  it("cleans up uploaded Storage object and partial DB record when DB persistence fails", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const failingRepo: DocumentsRepository = {
      ...repo.repository,
      async createDocumentVersion() {
        throw new AppError(
          500,
          "DOCUMENT_VERSION_CREATE_FAILED",
          "Simulated DB version failure",
        );
      },
    };

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: failingRepo,
      }),
    });
    servers.push(server);

    const { response } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-alice",
      "rollback.pdf",
    );

    assert.equal(response.status, 500);
    assert.equal(storage.objects.size, 0);
    assert.equal(storage.removedPaths.length, 1);
    assert.equal(repo.documents.size, 0);
    assert.equal(repo.deletedDocumentIds.length, 1);
  });

  it("ignores spoofed user_id fields and isolates uploads across users", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const aliceForm = new FormData();
    aliceForm.append("user_id", BOB_ID);
    aliceForm.append("userId", BOB_ID);
    aliceForm.append(
      "file",
      new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
      "shared-name.pdf",
    );

    const aliceRes = await fetch(
      `${server.baseUrl}/api/documents?user_id=${BOB_ID}`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
        body: aliceForm,
      },
    );
    const aliceBody = (await aliceRes.json()) as {
      data: UploadDocumentResponseDto;
    };

    assert.equal(aliceRes.status, 201);
    const aliceDoc = repo.documents.get(aliceBody.data.document.id);
    const aliceVer = repo.versions.get(aliceBody.data.version.id);
    assert.equal(aliceDoc?.userId, ALICE_ID);
    assert.equal(aliceVer?.userId, ALICE_ID);
    assert.ok(aliceDoc?.storagePath.startsWith(`${ALICE_ID}/`));
    assert.equal("userId" in aliceBody.data.document, false);
    assert.equal("storagePath" in aliceBody.data.document, false);
    assert.equal("userId" in aliceBody.data.version, false);
    assert.equal("storagePath" in aliceBody.data.version, false);
    assert.equal("fileHash" in aliceBody.data.version, false);
    assert.equal("errorMessage" in aliceBody.data.version, false);

    const { body: bobBody } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-bob",
      "shared-name.pdf",
    );
    const bobDoc = repo.documents.get(bobBody.data.document.id);

    assert.equal(bobDoc?.userId, BOB_ID);
    assert.ok(bobDoc?.storagePath.startsWith(`${BOB_ID}/`));
    assert.notEqual(aliceDoc?.storagePath, bobDoc?.storagePath);
    assert.equal("userId" in bobBody.data.document, false);
    assert.equal("storagePath" in bobBody.data.document, false);
  });
});

describe("GET /api/documents, GET /api/documents/:id/download, DELETE /api/documents/:id", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("rejects unauthenticated requests across list, download, and delete with 401", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const docId = "33333333-3333-4333-8333-333333333333";

    const listRes = await fetch(`${server.baseUrl}/api/documents`);
    const dlRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/download`,
    );
    const delRes = await fetch(`${server.baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
    });

    assert.equal(listRes.status, 401);
    assert.equal(dlRes.status, 401);
    assert.equal(delRes.status, 401);
  });

  it("lists only current user's documents with pagination and without storage paths", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    await uploadPdfViaHttp(server.baseUrl, "token-alice", "a1.pdf", "Alice 1");
    await uploadPdfViaHttp(server.baseUrl, "token-alice", "a2.pdf", "Alice 2");
    await uploadPdfViaHttp(server.baseUrl, "token-alice", "a3.pdf", "Alice 3");
    await uploadPdfViaHttp(server.baseUrl, "token-bob", "b1.pdf", "Bob 1");

    // Page 1, limit 2 (spoofed ?user_id=BOB_ID must be ignored)
    const page1Res = await fetch(
      `${server.baseUrl}/api/documents?page=1&limit=2&user_id=${BOB_ID}`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(page1Res.status, 200);
    const page1Body = (await page1Res.json()) as {
      success: boolean;
      data: ListDocumentsResult;
    };

    assert.equal(page1Body.success, true);
    assert.equal(page1Body.data.documents.length, 2);
    assert.deepEqual(page1Body.data.pagination, {
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    assert.equal(page1Body.data.documents[0]?.title, "Alice 3");
    assert.equal(page1Body.data.documents[1]?.title, "Alice 2");
    assert.equal(page1Body.data.documents[0]?.currentVersion?.versionNumber, 1);
    assert.equal("storagePath" in page1Body.data.documents[0]!, false);
    assert.equal(
      "storagePath" in page1Body.data.documents[0]!.currentVersion!,
      false,
    );

    // Page 2, limit 2
    const page2Res = await fetch(
      `${server.baseUrl}/api/documents?page=2&limit=2`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    const page2Body = (await page2Res.json()) as {
      success: boolean;
      data: ListDocumentsResult;
    };
    assert.equal(page2Res.status, 200);
    assert.equal(page2Body.data.documents.length, 1);
    assert.equal(page2Body.data.documents[0]?.title, "Alice 1");
    assert.equal(page2Body.data.pagination.hasNextPage, false);
    assert.equal(page2Body.data.pagination.hasPreviousPage, true);

    // Invalid pagination query
    const invalidRes = await fetch(
      `${server.baseUrl}/api/documents?page=0&limit=500`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(invalidRes.status, 400);
  });

  it("issues short-lived signed URLs for owners and blocks cross-user or missing downloads", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
        signedUrlExpiresSeconds: 60,
      }),
    });
    servers.push(server);

    const { body: uploaded } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-alice",
      "secret-brief.pdf",
      "Secret Brief",
    );
    const aliceDocId = uploaded.data.document.id;

    // Invalid UUID -> 400
    const badIdRes = await fetch(
      `${server.baseUrl}/api/documents/not-a-uuid/download`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(badIdRes.status, 400);

    // Missing UUID -> 404
    const missingRes = await fetch(
      `${server.baseUrl}/api/documents/99999999-9999-4999-8999-999999999999/download`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(missingRes.status, 404);

    // Cross-user IDOR attempt by Bob -> 404, no signed URL generated
    const bobAttempt = await fetch(
      `${server.baseUrl}/api/documents/${aliceDocId}/download`,
      { headers: { Authorization: "Bearer token-bob" } },
    );
    assert.equal(bobAttempt.status, 404);
    assert.equal(storage.signedUrlCalls.length, 0);

    // Owner Alice succeeds -> 200 with short-lived signed URL
    const aliceRes = await fetch(
      `${server.baseUrl}/api/documents/${aliceDocId}/download`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(aliceRes.status, 200);
    const dlBody = (await aliceRes.json()) as {
      success: boolean;
      data: DocumentDownloadResult;
    };

    assert.equal(dlBody.success, true);
    assert.equal(dlBody.data.documentId, aliceDocId);
    assert.equal(dlBody.data.fileName, "secret-brief.pdf");
    assert.equal(dlBody.data.expiresInSeconds, 60);
    assert.ok(dlBody.data.signedUrl.includes("signed-ttl-60"));
    assert.equal(storage.signedUrlCalls.length, 1);
    assert.equal(
      storage.signedUrlCalls[0]?.storagePath,
      repo.documents.get(aliceDocId)?.storagePath,
    );
    assert.equal("storagePath" in dlBody.data, false);
    assert.equal("userId" in dlBody.data, false);
  });

  it("prevents cross-user deletion and deletes multi-version documents cleanly", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: storage.service,
        repository: repo.repository,
      }),
    });
    servers.push(server);

    const { body: uploaded } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-alice",
      "multi.pdf",
      "Multi Version Doc",
    );
    const docId = uploaded.data.document.id;

    // Seed a second version for the same document in storage + repo
    const v2Id = "44444444-4444-4444-8444-444444444444";
    const v2Path = `${ALICE_ID}/${docId}/${v2Id}.pdf`;
    await storage.service.uploadPdf({
      storagePath: v2Path,
      buffer: VALID_PDF_BUFFER,
      contentType: "application/pdf",
    });
    await repo.repository.createDocumentVersion(
      {
        userId: ALICE_ID,
        email: "alice@virallens.ai",
        fullName: "Alice",
        role: "authenticated",
        accessToken: "token-alice",
      },
      {
        id: v2Id,
        documentId: docId,
        versionNumber: 2,
        storagePath: v2Path,
        fileHash: "abc123",
        fileSizeBytes: VALID_PDF_BUFFER.byteLength,
      },
    );
    assert.equal(storage.objects.size, 2);

    // Bob cannot delete Alice's document
    const bobDelete = await fetch(`${server.baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer token-bob" },
    });
    assert.equal(bobDelete.status, 404);
    assert.equal(storage.objects.size, 2);
    assert.equal(repo.documents.size, 1);

    // Alice deletes her multi-version document
    const aliceDelete = await fetch(
      `${server.baseUrl}/api/documents/${docId}`,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(aliceDelete.status, 200);
    const delBody = (await aliceDelete.json()) as {
      success: boolean;
      data: {
        deletedDocumentId: string;
        deletedVersionsCount: number;
        deletedStorageObjectsCount: number;
      };
    };

    assert.equal(delBody.success, true);
    assert.equal(delBody.data.deletedDocumentId, docId);
    assert.equal(delBody.data.deletedVersionsCount, 2);
    assert.equal(delBody.data.deletedStorageObjectsCount, 2);
    assert.equal(storage.objects.size, 0);
    assert.equal(repo.documents.size, 0);
    assert.equal(repo.versions.size, 0);

    // Deleting again returns 404
    const secondDelete = await fetch(
      `${server.baseUrl}/api/documents/${docId}`,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(secondDelete.status, 404);
  });

  it("handles Storage deletion failure without removing DB metadata, and marks DB failed if DB delete fails after Storage removal", async () => {
    const storage = createInMemoryStorage();
    const repo = createInMemoryDocumentsRepository();

    let failStorageDelete = true;
    const flakyStorage: StorageService = {
      ...storage.service,
      async removeObjects(paths) {
        if (failStorageDelete) {
          throw new AppError(
            502,
            "STORAGE_DELETE_FAILED",
            "Simulated storage delete outage",
          );
        }
        await storage.service.removeObjects(paths);
      },
    };

    let failDbDelete = false;
    const flakyRepo: DocumentsRepository = {
      ...repo.repository,
      async deleteDocument(auth, docId) {
        if (failDbDelete) {
          throw new AppError(
            500,
            "DOCUMENT_DELETE_FAILED",
            "Simulated DB delete failure",
          );
        }
        await repo.repository.deleteDocument(auth, docId);
      },
    };

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: flakyStorage,
        repository: flakyRepo,
      }),
    });
    servers.push(server);

    const { body: uploaded } = await uploadPdfViaHttp(
      server.baseUrl,
      "token-alice",
      "failure-test.pdf",
    );
    const docId = uploaded.data.document.id;

    // 1. Storage delete fails -> 502, DB record remains intact for safe retry
    const res1 = await fetch(`${server.baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(res1.status, 502);
    assert.equal(repo.documents.size, 1);
    assert.equal(storage.objects.size, 1);

    // 2. Storage succeeds, DB delete fails -> 500, DB record marked 'failed' (never misleadingly 'pending'/'ready')
    failStorageDelete = false;
    failDbDelete = true;
    const res2 = await fetch(`${server.baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(res2.status, 500);
    assert.equal(storage.objects.size, 0);
    assert.equal(repo.documents.get(docId)?.status, "failed");

    // 3. Retry succeeds idempotently once DB recovers
    failDbDelete = false;
    const res3 = await fetch(`${server.baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(res3.status, 200);
    assert.equal(repo.documents.size, 0);
  });
});
