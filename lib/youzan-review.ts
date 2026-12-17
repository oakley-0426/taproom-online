import type {BeerSales, SalesIssue} from './youzan-sales-analysis';

export type IssueGroup = {
  key:string; issue:SalesIssue; rows:SalesIssue[]; reasons:string[];
};
export function groupSalesIssues(issues:SalesIssue[]) {
  const grouped=new Map<string,IssueGroup>();
  for(const row of issues) {
    // Only a stable item/SKU can be corrected once for many orders. A refund
    // or a pour confirmation always belongs to one specific order line.
    const area=row.area??(row.review==='product'?'product':row.review==='evidence'?'pour':'amount');
    const target=area==='product'&&row.productKey ? row.productKey :
      area==='supply' ? row.beerId||row.beerName : [row.orderId,row.lineId];
    const key=JSON.stringify([row.scope??'day',area,target]);
    const g=grouped.get(key)??{key,issue:row,rows:[],reasons:[]};
    if(!g.reasons.includes(row.reason))g.reasons.push(row.reason);
    g.rows.push(row);
    grouped.set(key,g);
  }
  const groups=[...grouped.values()];
  return {
    day:groups.filter(g=>g.issue.scope!=='cycle'&&g.issue.area!=='supply'),
    supply:groups.filter(g=>g.issue.scope!=='cycle'&&g.issue.area==='supply'),
    cycle:groups.filter(g=>g.issue.scope==='cycle'),
  };
}

export function hoursNote(status:BeerSales['hoursStatus']) {
  switch(status) {
    case 'unmapped':return '关联酒款后可匹配上枪记录';
    case 'overlap':return '同时有多桶在售，时段重叠';
    case 'missing':return '当晚未找到上枪时段';
    case 'incomplete':return '上枪或下枪时间不完整';
    default:return '';
  }
}
export function unknownServings(row:Pick<BeerSales,'cupSizes'>) {
  return row.cupSizes?.reduce((n,c)=>n+(c.ml===null?c.cups:0),0)??0;
}
export const reportHref=(day:string)=>'/?view=reports&day='+encodeURIComponent(day);
