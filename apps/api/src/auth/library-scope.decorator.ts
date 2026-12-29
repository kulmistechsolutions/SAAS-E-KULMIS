import { SetMetadata } from "@nestjs/common";

export const LIBRARY_SCOPE_KEY = "libraryScope";

/**
 * This route may be reached with a library token.
 *
 * The library portal opens with a student ID and no password, so its token
 * proves nothing about who is holding it. It may read the library and nothing
 * else: a student's fees and results sit behind their password.
 */
export const LibraryScope = () => SetMetadata(LIBRARY_SCOPE_KEY, true);
