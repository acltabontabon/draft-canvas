/**
 * Discovery: a deterministic read of source a person has on their own machine, into facts they can
 * look at and choose from. It reads through a reader it is handed and nothing else, runs nothing,
 * fetches nothing, and changes no diagram: what a snapshot holds reaches a diagram only when the
 * person adds it.
 *
 * This is the whole of it for the Node side and for the worker. The editor takes the contract and
 * the comparison from their own modules, never from here, so the providers and their parser stay
 * out of its bundle.
 */

export * from './cache';
export * from './contract';
export * from './diff';
export * from './reader';
export * from './run';
export * from './sanitize';
export * from './sentences';
export { PROVIDERS, asyncapiProvider, composeProvider, manifestProvider, openapiProvider, springProvider } from './providers';
export { composeFiles, knownImage, readCompose, type ComposeService } from './providers/compose';
