/**
 * The providers that ship: what each reads is said at the top of its own file. In id order, the
 * order a run takes them in.
 */

import type { Provider } from '../run';
import { composeProvider } from './compose';
import { manifestProvider } from './manifest';
import { springProvider } from './spring';

export { composeProvider } from './compose';
export { manifestProvider } from './manifest';
export { springProvider } from './spring';

export const PROVIDERS: readonly Provider[] = [composeProvider, manifestProvider, springProvider];
