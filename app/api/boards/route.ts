import {readBoardOverview} from '@/lib/board-overview-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=readBoardOverview;
export {moveBoardSlots as POST} from '@/lib/board-slot-swap-db';
