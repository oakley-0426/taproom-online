/** Exact list validation from the authorized workbook, sheet 数据表, cells L2:L3.
 * This dictionary is not supplier master data and must never create business records.
 */
export const SUPPLIER_LABELS=Object.freeze([
  '壹田','欧赐','麦客','楚门','万多吉','18号','欧华','惠同学','玖璋','啤迢客',
  'Terry','拖船酿造','蜘蛛酿造','潮白河精酿','立吞','Overtone','狸造','自采供应商','顽啤猴','饮可 老莫',
] as const);

export const SUPPLIER_LABEL_SOURCE=Object.freeze({
  fileName:'季节款酒款信息_数据表_酒款信息（总）.xlsx',sheet:'数据表',range:'L2:L3',
  sha256:'f22753bd2fac7e65cc438eead1940fecd59b1b1874e03214f30bea93573ae8ed',
});

export function isSupplierLabel(value:unknown):value is string{
  return typeof value==='string'&&(SUPPLIER_LABELS as readonly string[]).includes(value);
}

/** Existing out-of-list values remain selectable, without expanding the dictionary. */
export function supplierLabelOptions(current:unknown):readonly string[]{
  return typeof current==='string'&&current!==''&&!isSupplierLabel(current)?[...SUPPLIER_LABELS,current]:SUPPLIER_LABELS;
}

/** Only an explicit save can map a label to a supplier ID; preserve an unchanged legacy value. */
export function validateSupplierLabel(value:unknown,previous?:unknown):string{
  if(typeof value==='string'&&value===previous)return value;
  if(value===''||isSupplierLabel(value))return value;
  throw Error('请选择已有供应商标签；原有历史标签可保持不变');
}
