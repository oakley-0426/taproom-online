import type {Beer,Store,Slot} from './domain';

/** Business classification, independent from physical taps and sales positions. */
export const BEER_BOARDS=[
 {id:'resident',name:'A板',index:0},
 {id:'crisp',name:'B板',index:1},
 {id:'hoppy',name:'C板',index:2},
 {id:'special',name:'D板',index:3},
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
// The original four masters retain their documented default classification.
export function beerBoard(beer:Pick<Beer,'id'|'board'>,_store?:Pick<Store,'kegs'|'sessions'>):BeerBoardId|undefined{
 if(beer.board!==undefined)return isBeerBoard(beer.board)?beer.board:undefined;
 return fixedBoards[beer.id];
}

/** Compatibility for callers that present numbered positions as choices. */
export function match(_beer:Beer,slot:Slot){
 return {ok:/^[A-D][1-5]$/.test(slot.id),manual:false};
}
export function beerBoardName(value:BeerBoardId|''|undefined){return BEER_BOARDS.find(board=>board.id===value)?.name||'待补所属酒板';}
