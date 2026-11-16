import {redirect} from 'next/navigation';
import {salesBoardHref} from '@/lib/sales-board-link';

// Keep existing bookmarks and notification links working, without a second editor surface.
export default async function SuccessionPage({searchParams}:{searchParams:Promise<{slotId?:string|string[]}>}){
 const {slotId}=await searchParams;
 redirect(salesBoardHref(slotId));
}
