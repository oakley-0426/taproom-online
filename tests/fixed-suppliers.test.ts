import assert from 'node:assert/strict';
import {test} from 'node:test';
import {FIXED_SUPPLIERS,FIXED_SUPPLIER_IDS,FIXED_SUPPLIER_SOURCE,fixedSupplier,fixedSupplierCleanupFilter} from '../lib/fixed-suppliers';

// User-confirmed Feishu payment choices, including the two separate Terry options.
// Keep this expectation independent of the exported list so option loss, edits or
// reordering cannot silently regenerate permanent IDs.
const expectedNames=[
 '啤迢客 陈政','欧华 魏景','玖璋 张宏','万多吉 万多吉商贸','Terry 谭悦','麦客 栗辉',
 '野风筝 徐晗','餐 栗红','欧赐 陆余珍','楚门 张浩','18精酿 王云朋','邹锐 招行账户',
 '杯勒爷 宣圆圆','易拉罐 Kegland','啤气 对公账户','洪雨 刘阳','惠同学 张海慧',
 'Terry 谭悦（酿造费用）','潮河精酿啤酒铺','贵州行匠酒业有限公司','短吻鳄 上海壹田',
 '狸造 秦学','顽啤猴','饮可 老莫'
];
const expectedIds=Array.from({length:24},(_,index)=>'fixed-supplier-feishu-'+String(index+1).padStart(3,'0'));

test('permanent supplier masters keep the exact confirmed 24 names, order and IDs',()=>{
 assert.equal(FIXED_SUPPLIER_SOURCE,'feishu-payment-2026-10-27');
 assert.deepEqual(FIXED_SUPPLIERS.map(item=>item.name),expectedNames);
 assert.deepEqual(FIXED_SUPPLIERS.map(item=>item.id),expectedIds);
 assert.deepEqual(FIXED_SUPPLIER_IDS,expectedIds);
 assert.equal(new Set(FIXED_SUPPLIER_IDS).size,24);
 assert.equal(new Set(FIXED_SUPPLIERS.map(item=>item.name)).size,24);
 assert(!FIXED_SUPPLIERS.some(item=>String(item.name)==='新供应商'),'the add-new option is not a supplier master');
});

test('fixed supplier IDs are immutable, exact identities with distinct Terry masters',()=>{
 assert(Object.isFrozen(FIXED_SUPPLIERS));assert(Object.isFrozen(FIXED_SUPPLIER_IDS));
 for(const entry of FIXED_SUPPLIERS){assert(Object.isFrozen(entry));assert.equal(fixedSupplier(entry.id),entry);}
 assert.throws(()=>{(FIXED_SUPPLIERS as any).push({id:'changed',name:'changed'});},TypeError);
 assert.throws(()=>{(FIXED_SUPPLIERS[0] as any).name='changed';},TypeError);
 assert.equal(fixedSupplier('fixed-supplier-feishu-005')?.name,'Terry 谭悦');
 assert.equal(fixedSupplier('fixed-supplier-feishu-018')?.name,'Terry 谭悦（酿造费用）');
 assert.notEqual(fixedSupplier('fixed-supplier-feishu-005')?.id,fixedSupplier('fixed-supplier-feishu-018')?.id);
 for(const unknown of [undefined,null,{},'Terry 谭悦','fixed-supplier-feishu-025',' fixed-supplier-feishu-001','FIXED-SUPPLIER-FEISHU-001'])assert.equal(fixedSupplier(unknown),undefined);
});

test('synthetic cleanup excludes canonical IDs without relying on mutable record flags',()=>{
 const filter=fixedSupplierCleanupFilter();assert.deepEqual(filter,{_id:{$nin:expectedIds}});
 filter._id.$nin.pop();
 assert.deepEqual(fixedSupplierCleanupFilter(),{_id:{$nin:expectedIds}},'callers cannot mutate the permanent baseline through a cleanup filter');
 assert.deepEqual(FIXED_SUPPLIER_IDS,expectedIds);
});
