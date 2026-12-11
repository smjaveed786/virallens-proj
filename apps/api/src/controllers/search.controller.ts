import type { Request, Response } from "express";
import { z } from "zod";
import {
  DEFAULT_SEARCH_TOP_K,
  defaultSearchService,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_TOP_K,
  MIN_SEARCH_QUERY_LENGTH,
  type SearchService,
} from "../services/search.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { AppError } from "../utils/appError.js";

// Client-supplied userId / user_id fields are stripped; identity comes strictly from req.auth.
const searchBodySchema = z
  .object({
    query: z
      .string({ error: "Query string is required" })
      .trim()
      .min(MIN_SEARCH_QUERY_LENGTH, "Search query cannot be empty")
      .max(
        MAX_SEARCH_QUERY_LENGTH,
        `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer`,
      ),
    topK: z.coerce
      .number()
      .int("topK must be an integer")
      .min(1, "topK must be at least 1")
      .max(MAX_SEARCH_TOP_K, `topK cannot exceed ${MAX_SEARCH_TOP_K}`)
      .default(DEFAULT_SEARCH_TOP_K),
    documentId: z.string().uuid("Invalid document ID format").optional(),
    versionId: z.string().uuid("Invalid version ID format").optional(),
  })
  .refine(
    (data) => !(data.versionId !== undefined && data.documentId === undefined),
    {
      message: "documentId is required when versionId is specified",
      path: ["versionId"],
    },
  );

function formatZodIssues(issues: z.ZodIssue[]) {
  return issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export function createSearchController(
  searchService: SearchService = defaultSearchService,
) {
  return {
    async search(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedBody = searchBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid search request body",
          formatZodIssues(parsedBody.error.issues),
        );
      }

      const result = await searchService.searchDocuments(req.auth, {
        query: parsedBody.data.query,
        topK: parsedBody.data.topK,
        ...(parsedBody.data.documentId !== undefined
          ? { documentId: parsedBody.data.documentId }
          : {}),
        ...(parsedBody.data.versionId !== undefined
          ? { versionId: parsedBody.data.versionId }
          : {}),
      });

      sendSuccess(res, result, 200);
    },
  };
}
