/**
 * How a check reads a repository: through a reader it is handed, and nothing else. The contract is
 * discovery's (`discovery/reader.ts`), shared so a check and a provider read source under the same
 * limits; it is named here so the checks keep one place to take it from.
 */

export { memoryReader, normalizeRepoPath, REPO_LIMITS, type ReadResult, type RepoLimits, type RepoListing, type RepoReader } from '../../discovery/reader';
