import { AppError } from "./appError.js";

export const VECTOR_DIMENSIONS = 1536;

export function formatPgVectorLiteral(
  vector: number[],
  expectedDimensions = VECTOR_DIMENSIONS,
): string {
  if (!Array.isArray(vector) || vector.length !== expectedDimensions) {
    throw new AppError(
      500,
      "INVALID_EMBEDDING_VECTOR",
      `Vector dimension mismatch: expected ${expectedDimensions}`,
    );
  }

  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new AppError(
        500,
        "INVALID_EMBEDDING_VECTOR",
        "Vector contains non-finite values",
      );
    }
  }

  return `[${vector.join(",")}]`;
}
