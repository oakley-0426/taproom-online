import type {Beer,Store,Slot} from './domain';

/** Business classification, independent from physical taps and sales positions. */
export const BEER_BOARDS=[
 {id:'resident',name:'常驻与传统',index:0},
 {id:'crisp',name:'清爽与拉格',index:1},
 {id:'hoppy',name:'酒花与IPA',index:2},
 {id:'special',name:'尖货与风味',index:3},
] as const;
export type BeerBoardId=typeof BEER_BOARDS[number]['id'];
const fixedBoards:Record<string,BeerBoardId>={'fixed-normal':'resident','fixed-chat':'resident','fixed-east':'resident','fixed-maao':'crisp'};
export function isBeerBoard(value:unknown):value is BeerBoardId{return BEER_BOARDS.some(board=>board.id===value);}
/** Omission preserves a newer master when an older editor saves unrelated data. */
export function optionalBeerBoard(value:unknown,existing?:BeerBoardId|''):BeerBoardId|''|undefined{
 if(value===undefined)return existing;
 if(value===''||isBeerBoard(value))return value;
 throw Error('所属酒板只能选择四种酒板之一，未知可留待补充');
}
/** Never infer a business board from beer style or a merely available position.
 * Legacy physical assignments are usable only when all current facts agree.
 * An explicit empty classification suppresses this compatibility fallback. */
export function beerBoard(beer:Pick<Beer,'id'|'board'>,store?:Pick<Store,'kegs'|'sessions'>):BeerBoardId|undefined{
 if(beer.board!==undefined)return isBeerBoard(beer.board)?beer.board:undefined;
 if(fixedBoards[beer.id])return fixedBoards[beer.id];
 if(!store)return undefined;
 const kegs=store.kegs.filter(keg=>keg.beerId===beer.id),positions=[...kegs.filter(keg=>['ready','partial','active','hold'].includes(keg.status)).map(keg=>keg.slot),...store.sessions.filter(session=>!session.end&&kegs.some(keg=>keg.id===session.kegId)).map(session=>session.slot)].filter(Boolean);
 if(!positions.length||positions.some(position=>!/^([A-D])[1-5]$/.test(position)))return undefined;
 const indices=new Set(positions.map(position=>position.charCodeAt(0)-65));
 return indices.size===1?BEER_BOARDS[[...indices][0]]?.id:undefined;
}
export function match(b:Beer,s:Slot){
 if(s.fixed)return {ok:b.id===s.fixed,manual:false};
 if(['A4','A5'].includes(s.id))return {ok:true,manual:true};
 if(s.origin==='欧美'&&!['欧洲','美洲'].includes(b.origin))return {ok:false,manual:false};
 if(s.origin&&s.origin!=='欧美'&&b.origin!==s.origin)return {ok:false,manual:false};
 if(s.styles&&!s.styles.includes(b.style))return {ok:s.id==='C5'&&b.style.includes('IPA'),manual:true};
 if(s.tag&&!b.tags.includes(s.tag))return {ok:false,manual:false};
 if(['B4','B5'].includes(s.id)&&['其他','待分类'].includes(b.style))return {ok:false,manual:false};
 return {ok:true,manual:s.board===2&&['中国','未知'].includes(b.origin)};
}

/** On the sales board the maintained classification determines ordinary positions.
 * A fixed position still belongs to its specific beer. */
export function boardSlotMatch(beer:Beer,slot:Slot,state:Pick<Store,'kegs'|'sessions'>){
 const ok=beerBoard(beer,state)===BEER_BOARDS[slot.board]?.id&&(!slot.fixed||slot.fixed===beer.id);
 return {ok,manual:ok&&match(beer,slot).manual};
}
export function beerBoardName(value:BeerBoardId|''|undefined){return BEER_BOARDS.find(board=>board.id===value)?.name||'待补所属酒板';}
