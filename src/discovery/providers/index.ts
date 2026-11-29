/**
 * The providers that ship: what each reads is said at the top of its own file. In id order, the
 * order a run takes them in.
 */

import type { Provider } from '../run';
import { asyncapiProvider } from './asyncapi';
import { composeProvider } from './compose';
import { manifestProvider } from './manifest';
import { openapiProvider } from './openapi';
import { springProvider } from './spring';

export { asyncapiProvider } from './asyncapi';
export { composeProvider } from './compose';
export { manifestProvider } from './manifest';
export { openapiProvider } from './openapi';
export { springProvider } from './spring';

export const PROVIDERS: readonly Provider[] = [asyncapiProvider, composeProvider, manifestProvider, openapiProvider, springProvider];
