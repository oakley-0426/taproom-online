/** User-confirmed permanent master data, verified against the Feishu payment
 * definition on 2026-10-27. Keep IDs and names stable; test fixtures, approval
 * history and later remote option changes must never regenerate this baseline.
 * These are supplier masters, independent of the historical Excel label list.
 */
export const FIXED_SUPPLIER_SOURCE='feishu-payment-2026-10-27';
export const FIXED_SUPPLIERS=Object.freeze([
  Object.freeze({id:'fixed-supplier-feishu-001',name:"啤迢客 陈政"}),
  Object.freeze({id:'fixed-supplier-feishu-002',name:"欧华 魏景"}),
  Object.freeze({id:'fixed-supplier-feishu-003',name:"玖璋 张宏"}),
  Object.freeze({id:'fixed-supplier-feishu-004',name:"万多吉 万多吉商贸"}),
  Object.freeze({id:'fixed-supplier-feishu-005',name:"Terry 谭悦"}),
  Object.freeze({id:'fixed-supplier-feishu-006',name:"麦客 栗辉"}),
  Object.freeze({id:'fixed-supplier-feishu-007',name:"野风筝 徐晗"}),
  Object.freeze({id:'fixed-supplier-feishu-008',name:"餐 栗红"}),
  Object.freeze({id:'fixed-supplier-feishu-009',name:"欧赐 陆余珍"}),
  Object.freeze({id:'fixed-supplier-feishu-010',name:"楚门 张浩"}),
  Object.freeze({id:'fixed-supplier-feishu-011',name:"18精酿 王云朋"}),
  Object.freeze({id:'fixed-supplier-feishu-012',name:"邹锐 招行账户"}),
  Object.freeze({id:'fixed-supplier-feishu-013',name:"杯勒爷 宣圆圆"}),
  Object.freeze({id:'fixed-supplier-feishu-014',name:"易拉罐 Kegland"}),
  Object.freeze({id:'fixed-supplier-feishu-015',name:"啤气 对公账户"}),
  Object.freeze({id:'fixed-supplier-feishu-016',name:"洪雨 刘阳"}),
  Object.freeze({id:'fixed-supplier-feishu-017',name:"惠同学 张海慧"}),
  Object.freeze({id:'fixed-supplier-feishu-018',name:"Terry 谭悦（酿造费用）"}),
  Object.freeze({id:'fixed-supplier-feishu-019',name:"潮河精酿啤酒铺"}),
  Object.freeze({id:'fixed-supplier-feishu-020',name:"贵州行匠酒业有限公司"}),
  Object.freeze({id:'fixed-supplier-feishu-021',name:"短吻鳄 上海壹田"}),
  Object.freeze({id:'fixed-supplier-feishu-022',name:"狸造 秦学"}),
  Object.freeze({id:'fixed-supplier-feishu-023',name:"顽啤猴"}),
  Object.freeze({id:'fixed-supplier-feishu-024',name:"饮可 老莫"}),
] as const);
export const FIXED_SUPPLIER_IDS=Object.freeze(FIXED_SUPPLIERS.map(supplier=>supplier.id));
export function fixedSupplier(id:unknown){return FIXED_SUPPLIERS.find(supplier=>supplier.id===id);}
/** Test-data maintenance must preserve the canonical IDs, even without markers. */
export function fixedSupplierCleanupFilter(){return {_id:{$nin:[...FIXED_SUPPLIER_IDS]}};}
