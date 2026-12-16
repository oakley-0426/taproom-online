import {beerBoardName} from './beer-board';
import {catalogFields,catalogPurchasePriceState,type CatalogRow} from './catalog';
/** Display indices are stable UI keys. They never enter the 30-value storage protocol. */
export const catalogDisplayFields=[...catalogFields,'酒厂／品牌','英文酒厂／品牌','酒型','门店风味标签','苦度 IBU','可用备用桶数','店外预定桶数','在途待收桶数','所属酒板'];
for(const [index,label] of Object.entries({0:'中文酒名',1:'酒精度 ABV（%）',6:'酒标图',7:'产品图',8:'酒款海报',10:'默认杯型',11:'门店售价',12:'易拉罐售价',14:'订购规格',15:'实付价（元/桶）',17:'下一款上枪酒',20:'销售位',26:'微信酒单文案',28:'未开桶数',29:'实物总桶数'}))catalogDisplayFields[Number(index)]=label;
export const catalogMainIndices=[...catalogFields.map((_,index)=>index).filter(index=>![16,23,24,25].includes(index)),30,31,32,33,34,38];
export const catalogInventoryIndices=[35,36,37];
export const catalogAllDisplayIndices=[...catalogMainIndices,...catalogInventoryIndices];
export const catalogTasteTags=['果泥','酸','偏酸','偏甜'];
export function catalogDisplayValue(row:CatalogRow,index:number):string{
 if(index===38)return beerBoardName(row.board);
 if(index===30)return row.brewery||'';if(index===31)return row.breweryEnglishName||'';if(index===32)return row.styleLabel||row.style||'';if(index===33)return (row.tags||[]).join('、');if(index===34)return row.ibu??'';
 if(index===4)return row.originLabel||row.origin||row.values[4]||'';
 if(index===17)return row.values[17]?row.values[17]+'（历史文字；销售位接续计划待完善）':'未设置／待完善';
 if(index===15&&catalogPurchasePriceState(row.values).conflict)return `历史价格待核对：采购价格 ${row.values[15]||'未填'}；进店价 ${row.values[25]||'未填'}`;
 if(index===18){const old=[row.values[16]&&'旧仓储：'+row.values[16],row.values[18]&&'旧物流：'+row.values[18]].filter(Boolean).join('；');const stats=row.catalogInventory;return stats?`${stats.reservedOutside===null?'店外预定待核对／权限受限':'店外预定 '+stats.reservedOutside}；${stats.transitOutstanding===null?'在途待收待核对／权限受限':'在途待收 '+stats.transitOutstanding}${stats.needsReview?'；部分明细待核对':''}${old?'；'+old+'（历史标签）':''}`:old?old+'（历史标签待核对）':'待核对';}
 if(index>=35&&index<=37){const stats=row.catalogInventory;if(!stats)return '';const value=index===35?stats.availableReserve:index===36?stats.reservedOutside:stats.transitOutstanding;return value===null?'待核对／权限受限':String(value);}
 return row.values[index]??'';
}
export const catalogDisplayValues=(row:CatalogRow)=>catalogDisplayFields.map((_,index)=>catalogDisplayValue(row,index));
export function catalogExportRows(rows:CatalogRow[],indices=catalogAllDisplayIndices){return [indices.map(index=>catalogDisplayFields[index]),...rows.map(row=>indices.map(index=>catalogDisplayValue(row,index)))];}
