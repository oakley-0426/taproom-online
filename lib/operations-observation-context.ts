import {AsyncLocalStorage} from 'node:async_hooks';
import type {AuthorizedActor} from './authorization';
export const observationRequestContext=new AsyncLocalStorage<{request:Request;user?:AuthorizedActor}>();
/** Reuse the original authentication result. Observation never performs its own awaited auth lookup. */
export function registerObservationActor(user:AuthorizedActor){const context=observationRequestContext.getStore();if(context&&!context.user)context.user=user;}
