import {observeRequestHandler} from '@/lib/operations-observation-server';
import {createSystemAssistantHandlers} from '@/lib/system-assistant';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const handlers=createSystemAssistantHandlers();
export const GET=handlers.GET;
export const POST=observeRequestHandler('assistant','assistant.request',handlers.POST);
