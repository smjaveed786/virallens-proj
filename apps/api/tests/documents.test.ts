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
  StorageService,
  UploadPdfObjectInput,
} from "../src/services/storage.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  DocumentRecord,
  DocumentVersionRecord,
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
} {
  const objects = new Map<string, UploadPdfObjectInput>();
  const removedPaths: string[] = [];

  return {
    objects,
    removedPaths,
    service: {
      async uploadPdf(input) {
        if (objects.has(input.storagePath)) {
          throw new AppError(409, "STORAGE_CONFLICT", "Object already exists");
        }
        objects.set(input.storagePath, input);
      },
      async removeObject(storagePath) {
        removedPaths.push(storagePath);
        objects.delete(storagePath);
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
        const now = new Date().toISOString();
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
    },
  };
}

const multiUserVerifier: TokenVerifier = async (token) => {
  if (token === "token-alice") {
    return {
      userId: "11111111-1111-4111-8111-111111111111",
      email: "alice@virallens.ai",
      fullName: "Alice",
      role: "authenticated",
    };
  }
  if (token === "token-bob") {
    return {
      userId: "22222222-2222-4222-8222-222222222222",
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

    // Also verify validator enforces maxBytes directly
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

    const uploadOnce = async (title?: string) => {
      const form = new FormData();
      if (title) {
        form.append("title", title);
      }
      form.append(
        "file",
        new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
        "../../quarterly?.pdf",
      );

      return fetch(`${server.baseUrl}/api/documents`, {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
        body: form,
      });
    };

    const res1 = await uploadOnce("Q4 Report");
    assert.equal(res1.status, 201);
    const body1 = (await res1.json()) as {
      success: boolean;
      data: {
        document: DocumentRecord;
        version: DocumentVersionRecord;
      };
    };

    const aliceId = "11111111-1111-4111-8111-111111111111";
    const expectedPath1 = `${aliceId}/${body1.data.document.id}/${body1.data.version.id}.pdf`;

    assert.equal(body1.success, true);
    assert.equal(body1.data.document.userId, aliceId);
    assert.equal(body1.data.document.title, "Q4 Report");
    assert.equal(body1.data.document.fileName, "quarterly_.pdf");
    assert.equal(body1.data.document.mimeType, "application/pdf");
    assert.equal(body1.data.document.fileSizeBytes, VALID_PDF_BUFFER.byteLength);
    assert.equal(body1.data.document.storagePath, expectedPath1);
    assert.equal(body1.data.document.currentVersionId, body1.data.version.id);
    assert.equal(body1.data.version.versionNumber, 1);
    assert.equal(body1.data.version.fileHash, expectedHash);
    assert.equal(storage.objects.has(expectedPath1), true);
    assert.equal("publicUrl" in body1.data.document, false);

    // Duplicate filename upload creates a second distinct document & storage path
    const res2 = await uploadOnce();
    assert.equal(res2.status, 201);
    const body2 = (await res2.json()) as {
      success: boolean;
      data: {
        document: DocumentRecord;
        version: DocumentVersionRecord;
      };
    };

    assert.notEqual(body2.data.document.id, body1.data.document.id);
    assert.notEqual(
      body2.data.document.storagePath,
      body1.data.document.storagePath,
    );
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

    const form = new FormData();
    form.append(
      "file",
      new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
      "rollback.pdf",
    );

    const response = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: form,
    });

    assert.equal(response.status, 500);
    // No orphaned storage object or document row may remain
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

    const aliceId = "11111111-1111-4111-8111-111111111111";
    const bobId = "22222222-2222-4222-8222-222222222222";

    const aliceForm = new FormData();
    aliceForm.append("user_id", bobId);
    aliceForm.append("userId", bobId);
    aliceForm.append(
      "file",
      new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
      "shared-name.pdf",
    );

    const aliceRes = await fetch(
      `${server.baseUrl}/api/documents?user_id=${bobId}`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
        body: aliceForm,
      },
    );
    const aliceBody = (await aliceRes.json()) as {
      data: { document: DocumentRecord; version: DocumentVersionRecord };
    };

    assert.equal(aliceRes.status, 201);
    assert.equal(aliceBody.data.document.userId, aliceId);
    assert.equal(aliceBody.data.version.userId, aliceId);
    assert.ok(aliceBody.data.document.storagePath.startsWith(`${aliceId}/`));

    const bobForm = new FormData();
    bobForm.append(
      "file",
      new Blob([VALID_PDF_BUFFER], { type: "application/pdf" }),
      "shared-name.pdf",
    );

    const bobRes = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-bob" },
      body: bobForm,
    });
    const bobBody = (await bobRes.json()) as {
      data: { document: DocumentRecord; version: DocumentVersionRecord };
    };

    assert.equal(bobRes.status, 201);
    assert.equal(bobBody.data.document.userId, bobId);
    assert.ok(bobBody.data.document.storagePath.startsWith(`${bobId}/`));
    assert.notEqual(
      aliceBody.data.document.storagePath,
      bobBody.data.document.storagePath,
    );
  });
});
