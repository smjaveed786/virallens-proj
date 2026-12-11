import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import type { DocumentsService } from "../src/services/documents.service.js";
import type { TokenVerifier } from "../src/types/auth.js";
import type {
  DeleteDocumentResult,
  DocumentChunkRecord,
  DocumentDownloadResult,
  DocumentEmbeddingResult,
  DocumentExtractionResult,
  DocumentListItem,
  DocumentRecord,
  DocumentVersionRecord,
  DocumentVersionSummary,
  ListDocumentChunksResult,
  ListDocumentsResult,
  UploadDocumentResult,
} from "../src/types/documents.js";
import { AppError } from "../src/utils/appError.js";
import {
  toDeleteDocumentResponseDto,
  toDocumentChunkDto,
  toDocumentDownloadResponseDto,
  toDocumentEmbeddingResponseDto,
  toDocumentExtractionResponseDto,
  toDocumentListItemDto,
  toListDocumentChunksResponseDto,
  toListDocumentsResponseDto,
  toPublicDocumentDto,
  toPublicDocumentVersionDto,
  toUploadDocumentResponseDto,
} from "../src/utils/documentDto.js";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VERSION_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHUNK_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const INTERNAL_STORAGE_PATH = `${ALICE_ID}/${DOC_ID}/${VERSION_ID}.pdf`;

const verifier: TokenVerifier = async (token) => {
  if (token === "token-alice") {
    return {
      userId: ALICE_ID,
      email: "alice@virallens.ai",
      fullName: "Alice",
      role: "authenticated",
    };
  }
  throw new AppError(401, "INVALID_TOKEN", "Invalid authentication token");
};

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
    tokenVerifier: verifier,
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

function buildLeakyFixtures() {
  const document: DocumentRecord = {
    id: DOC_ID,
    userId: ALICE_ID,
    title: "Quarterly Financial Brief",
    fileName: "q4-brief.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 2048,
    storagePath: INTERNAL_STORAGE_PATH,
    status: "ready",
    currentVersionId: VERSION_ID,
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:01:00.000Z",
  };

  const version: DocumentVersionRecord = {
    id: VERSION_ID,
    documentId: DOC_ID,
    userId: ALICE_ID,
    versionNumber: 1,
    storagePath: INTERNAL_STORAGE_PATH,
    fileHash: "deadbeef1234",
    fileSizeBytes: 2048,
    pageCount: 2,
    status: "ready",
    errorMessage: "internal pg detail",
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:01:00.000Z",
  };

  // Intentionally attach extra internal fields as if leaked by a query or stub.
  const uploadResult = {
    document: { ...document, storageBucket: "virallens-documents" },
    version: { ...version, storageBucket: "virallens-documents" },
    userId: ALICE_ID,
    storagePath: INTERNAL_STORAGE_PATH,
  } as unknown as UploadDocumentResult;

  const listResult: ListDocumentsResult = {
    documents: [
      {
        id: DOC_ID,
        title: document.title,
        fileName: document.fileName,
        mimeType: document.mimeType,
        fileSizeBytes: document.fileSizeBytes,
        status: document.status,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
        userId: ALICE_ID,
        storagePath: INTERNAL_STORAGE_PATH,
        currentVersion: {
          id: VERSION_ID,
          versionNumber: 1,
          fileSizeBytes: 2048,
          pageCount: 2,
          status: "ready",
          createdAt: version.createdAt,
          userId: ALICE_ID,
          storagePath: INTERNAL_STORAGE_PATH,
          fileHash: "deadbeef1234",
        } as DocumentVersionSummary,
      } as DocumentListItem,
    ],
    pagination: {
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    },
  };

  const extractionResult = {
    documentId: DOC_ID,
    versionId: VERSION_ID,
    status: "ready",
    userId: ALICE_ID,
    storagePath: INTERNAL_STORAGE_PATH,
    extraction: {
      totalPages: 2,
      totalCharacters: 28,
      pages: [
        { pageNumber: 1, text: "Page one text", characterCount: 13 },
        { pageNumber: 2, text: "Page two text.", characterCount: 14 },
      ],
    },
    chunking: { chunkCount: 2, chunkSize: 1000, chunkOverlap: 150 },
  } as unknown as DocumentExtractionResult;

  const chunksResult: ListDocumentChunksResult = {
    documentId: DOC_ID,
    versionId: VERSION_ID,
    chunks: [
      {
        id: CHUNK_ID,
        documentId: DOC_ID,
        documentVersionId: VERSION_ID,
        chunkIndex: 0,
        pageNumber: 1,
        content: "Page one text",
        tokenCount: 3,
        metadata: {
          charStart: 0,
          charEnd: 13,
          chunkSize: 1000,
          chunkOverlap: 150,
          userId: ALICE_ID,
          storagePath: INTERNAL_STORAGE_PATH,
        },
        createdAt: "2026-12-11T00:01:00.000Z",
        userId: ALICE_ID,
        storagePath: INTERNAL_STORAGE_PATH,
      } as DocumentChunkRecord,
    ],
    pagination: {
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    },
  };

  const embeddingResult = {
    documentId: DOC_ID,
    versionId: VERSION_ID,
    model: "gemini-embedding-001",
    dimensions: 1536,
    totalChunks: 1,
    embeddedChunks: 1,
    skippedChunks: 0,
    failedChunks: 0,
    batchesProcessed: 1,
    regenerated: false,
    status: "completed",
    userId: ALICE_ID,
    storagePath: INTERNAL_STORAGE_PATH,
  } as unknown as DocumentEmbeddingResult;

  const downloadResult = {
    documentId: DOC_ID,
    fileName: "q4-brief.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 2048,
    signedUrl: "https://storage.example.test/signed-download",
    expiresInSeconds: 60,
    expiresAt: "2026-12-11T00:02:00.000Z",
    userId: ALICE_ID,
    storagePath: INTERNAL_STORAGE_PATH,
  } as unknown as DocumentDownloadResult;

  const deleteResult = {
    deletedDocumentId: DOC_ID,
    deletedVersionsCount: 1,
    deletedStorageObjectsCount: 1,
    userId: ALICE_ID,
    storagePath: INTERNAL_STORAGE_PATH,
  } as unknown as DeleteDocumentResult;

  return {
    document,
    version,
    uploadResult,
    listResult,
    extractionResult,
    chunksResult,
    embeddingResult,
    downloadResult,
    deleteResult,
  };
}

function assertNoInternalFields(payloadText: string): void {
  for (const forbiddenKey of [
    "userId",
    "user_id",
    "storagePath",
    "storage_path",
    "storageBucket",
    "storage_bucket",
    "fileHash",
    "file_hash",
    "errorMessage",
  ]) {
    assert.equal(
      payloadText.includes(`"${forbiddenKey}"`),
      false,
      `Expected payload not to contain key "${forbiddenKey}"`,
    );
  }
  assert.equal(payloadText.includes(ALICE_ID), false);
  assert.equal(payloadText.includes(INTERNAL_STORAGE_PATH), false);
}

describe("Public document DTO mappers and controller sanitization", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("maps internal document and version records to clean public DTOs while preserving frontend fields", () => {
    const f = buildLeakyFixtures();

    const docDto = toPublicDocumentDto(f.document);
    assert.deepEqual(docDto, {
      id: DOC_ID,
      title: "Quarterly Financial Brief",
      fileName: "q4-brief.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 2048,
      status: "ready",
      currentVersionId: VERSION_ID,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:01:00.000Z",
    });

    const versionDto = toPublicDocumentVersionDto(f.version);
    assert.deepEqual(versionDto, {
      id: VERSION_ID,
      documentId: DOC_ID,
      versionNumber: 1,
      fileSizeBytes: 2048,
      pageCount: 2,
      status: "ready",
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:01:00.000Z",
    });

    assertNoInternalFields(JSON.stringify(toUploadDocumentResponseDto(f.uploadResult)));
    assertNoInternalFields(JSON.stringify(toDocumentListItemDto(f.listResult.documents[0]!)));
    assertNoInternalFields(JSON.stringify(toListDocumentsResponseDto(f.listResult)));
    assertNoInternalFields(JSON.stringify(toDocumentExtractionResponseDto(f.extractionResult)));
    assertNoInternalFields(JSON.stringify(toDocumentChunkDto(f.chunksResult.chunks[0]!)));
    assertNoInternalFields(JSON.stringify(toListDocumentChunksResponseDto(f.chunksResult)));
    assertNoInternalFields(JSON.stringify(toDocumentEmbeddingResponseDto(f.embeddingResult)));
    assertNoInternalFields(JSON.stringify(toDocumentDownloadResponseDto(f.downloadResult)));
    assertNoInternalFields(JSON.stringify(toDeleteDocumentResponseDto(f.deleteResult)));
  });

  it("sanitizes all HTTP document endpoints while preserving expected frontend contracts", async () => {
    const f = buildLeakyFixtures();

    const documentsService: DocumentsService = {
      uploadPdfDocument: async () => f.uploadResult,
      listDocuments: async () => f.listResult,
      getDownloadUrl: async () => f.downloadResult,
      deleteDocument: async () => f.deleteResult,
      extractDocumentText: async () => f.extractionResult,
      listDocumentChunks: async () => f.chunksResult,
      embedDocumentChunks: async () => f.embeddingResult,
    };

    const server = await startTestServer({ documentsService });
    servers.push(server);

    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from("%PDF-1.7\n%%EOF\n", "ascii")], {
        type: "application/pdf",
      }),
      "q4-brief.pdf",
    );

    const uploadRes = await fetch(`${server.baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadText = await uploadRes.text();
    assertNoInternalFields(uploadText);
    const uploadJson = JSON.parse(uploadText) as {
      success: boolean;
      data: {
        document: Record<string, unknown>;
        version: Record<string, unknown>;
      };
    };
    assert.equal(uploadJson.success, true);
    assert.equal(uploadJson.data.document.id, DOC_ID);
    assert.equal(uploadJson.data.document.title, "Quarterly Financial Brief");
    assert.equal(uploadJson.data.version.id, VERSION_ID);
    assert.equal(uploadJson.data.version.versionNumber, 1);

    const listRes = await fetch(`${server.baseUrl}/api/documents`, {
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assertNoInternalFields(listText);
    const listJson = JSON.parse(listText) as { data: ListDocumentsResult };
    assert.equal(listJson.data.documents[0]?.id, DOC_ID);
    assert.equal(listJson.data.documents[0]?.currentVersion?.id, VERSION_ID);

    const extractRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ID}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(extractRes.status, 200);
    const extractText = await extractRes.text();
    assertNoInternalFields(extractText);
    const extractJson = JSON.parse(extractText) as {
      data: DocumentExtractionResult;
    };
    assert.equal(extractJson.data.extraction.totalPages, 2);
    assert.equal(extractJson.data.chunking.chunkCount, 2);

    const chunksRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ID}/chunks`,
      {
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(chunksRes.status, 200);
    const chunksText = await chunksRes.text();
    assertNoInternalFields(chunksText);
    const chunksJson = JSON.parse(chunksText) as {
      data: ListDocumentChunksResult;
    };
    assert.equal(chunksJson.data.chunks[0]?.id, CHUNK_ID);
    assert.equal(chunksJson.data.chunks[0]?.metadata.charStart, 0);

    const embedRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ID}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(embedRes.status, 200);
    const embedText = await embedRes.text();
    assertNoInternalFields(embedText);
    const embedJson = JSON.parse(embedText) as {
      data: DocumentEmbeddingResult;
    };
    assert.equal(embedJson.data.status, "completed");
    assert.equal(embedJson.data.embeddedChunks, 1);

    const downloadRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ID}/download`,
      {
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(downloadRes.status, 200);
    const downloadText = await downloadRes.text();
    assertNoInternalFields(downloadText);
    const downloadJson = JSON.parse(downloadText) as {
      data: DocumentDownloadResult;
    };
    assert.equal(
      downloadJson.data.signedUrl,
      "https://storage.example.test/signed-download",
    );

    const deleteRes = await fetch(`${server.baseUrl}/api/documents/${DOC_ID}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(deleteRes.status, 200);
    const deleteText = await deleteRes.text();
    assertNoInternalFields(deleteText);
    const deleteJson = JSON.parse(deleteText) as {
      data: DeleteDocumentResult;
    };
    assert.equal(deleteJson.data.deletedDocumentId, DOC_ID);
  });
});
