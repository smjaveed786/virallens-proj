export interface SearchDocumentChunksInput {
  query: string;
  topK?: number;
  documentId?: string;
  versionId?: string;
}

export interface SearchChunkCitation {
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  fileName: string;
  pageNumber: number | null;
  chunkIndex: number;
}

export interface SearchResultChunk {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  fileName: string;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
  embeddingModel: string;
  similarity: number;
  citation: SearchChunkCitation;
}

export interface VectorSearchResponse {
  query: string;
  topK: number;
  model: string;
  dimensions: number;
  documentId: string | null;
  versionId: string | null;
  totalResults: number;
  results: SearchResultChunk[];
}
