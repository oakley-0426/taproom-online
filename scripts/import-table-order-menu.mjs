import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {MongoClient} from 'mongodb';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function requireValue(ok,reason){if(!ok)throw Error(reason);}
function money(value){requireValue(Number.isSafeInteger(value)&&value>=0,'商品价格无效');return value;}
function id(value){requireValue(Number.isSafeInteger(value)&&value>0,'来源 ID 无效');return String(value);}
function text(value,label){requireValue(typeof value==='string'&&value.trim(),label+'为空');return value;}
export function normalizeSnapshot(snapshot){
  requireValue(snapshot.channel==='store'&&Array.isArray(snapshot.items)&&snapshot.items.length===snapshot.total&&Array.isArray(snapshot.groups),'门店快照总数不符');
  const groups=snapshot.groups.map((g,position)=>({_id:'youzan:'+id(g.group_id),source:'youzan',name:text(g.title,'分组'),position,sourceGroupId:String(g.group_id)}));
  const names=new Map(groups.map(g=>[g.sourceGroupId,g.name]));
  requireValue(names.size===groups.length,'分组 ID 重复');
  let skuCount=0,summaryCount=0;
  const products=snapshot.items.map(item=>{
    const itemId=id(item.item_id);
    requireValue(item.kdt_id===45713492&&[0,1].includes(item.is_display)&&[1,2].includes(item.sold_status),'有赞门店或商品状态无效');
    const groupIds=[...new Set([...item.tag_ids,...item.second_tag_ids].map(id))];
    const groupNames=groupIds.map(k=>{requireValue(names.has(k),'商品分组缺少主档 '+k);return names.get(k);});
    const rows=item.sku_records.filter(v=>v.combinSku===false);
    const variants=rows.map(v=>{
      requireValue(v.itemId===item.item_id,'规格与商品不匹配');
      const name=JSON.parse(v.sku).map(x=>text(x.v,'规格名称')).join(' / ');
      return {id:id(v.skuId),name:text(name,'规格'),priceCents:money(v.price),available:v.disableStatus===0&&v.stockNum>0,barcode:v.barcode||'',sourceStock:v.stockNum,sourceDisabled:v.disableStatus};
    });
    skuCount+=rows.length;
    if(!variants.length){
      requireValue(item.sku_records.some(v=>v.combinSku===true),'缺少规格及汇总记录');
      summaryCount++;
      variants.push({id:'item-price',name:'默认规格',priceCents:money(item.price),available:item.sold_status===1,barcode:item.barcode||''});
    }
    requireValue(new Set(variants.map(v=>v.id)).size===variants.length,'商品内规格 ID 重复');
    return {_id:'youzan:'+itemId,name:text(item.title,'商品名称'),source:'youzan',sourceItemId:itemId,groups:groupNames,
      sourceGroups:item.tag_ids.map(String),sourceSecondGroups:item.second_tag_ids.map(String),
      status:item.is_display===0?'off':item.sold_status===2?'soldOut':'active',sourceDisplay:item.is_display,sourceSoldStatus:item.sold_status,
      basePriceCents:money(item.price),sourceStock:item.total_stock,barcode:item.barcode||'',imageUrl:item.images?.[0]?.image_url||'',
      images:(item.images||[]).map(i=>({url:i.image_url,id:String(i.image_id)})),variants};
  });
  requireValue(new Set(products.map(p=>p._id)).size===products.length,'商品 ID 重复');
  return {groups,products,counts:{products:products.length,skuCount,summaryCount,groups:groups.length}};
}
// Use only reviewed sales mappings effective on the snapshot day. An ambiguous
// product or an unverified similar title stays unlinked.
async function addLinks(db,products,asOf){
  const mapping=await db.collection('youzan_sales_records').find({kind:'mapping'}).toArray();
  const beers=new Set(await db.collection('beers').distinct('_id'));
  const links=new Map();
  for(const m of mapping){
    const period=m.periods?.filter(p=>p.fromDay<=asOf).sort((a,b)=>b.fromDay.localeCompare(a.fromDay))[0];
    if(!period)continue;
    const key=String(m.productId),choices=links.get(key)||new Set();
    choices.add(period.kind==='beer'&&beers.has(period.beerId)?period.beerId:null);
    links.set(key,choices);
  }
  for(const p of products){
    const choices=links.get(p.sourceItemId);
    if(choices?.size===1&&!choices.has(null))p.beerId=[...choices][0];
  }
}
async function changesFor(db,coll,requested){
  const ids=requested.map(v=>v._id);
  const existing=new Map((await db.collection(coll).find({_id:{$in:ids}}).toArray()).map(p=>[p._id,p]));
  const changes=[];
  for(const source of requested){
    const before=existing.get(source._id)||null;
    const sourceHash=digest(source);
    if(before?.sourceHash===sourceHash)continue;
    requireValue(!before||before.version===before.importVersion,'商品曾被人工更新，请先核对 '+source._id);
    const version=(before?.version||0)+1;
    changes.push({before,after:{...source,version,importVersion:version,sourceHash}});
  }
  return changes;
}
async function applyChanges(db,client,batches,reverse){
  const session=client.startSession();
  try{
    await session.withTransaction(async()=>{
      for(const [name,changes] of Object.entries(batches)){
        requireValue(['table_order_groups','table_order_products'].includes(name),'批次集合无效');
        if(!changes.length)continue;
        let matched=0,deleted=0;
        const ops=changes.map(row=>{
          const from=reverse?row.after:row.before,to=reverse?row.before:row.after;
          if(!from)return {insertOne:{document:to}};
          const filter={_id:from._id,version:from.version,sourceHash:from.sourceHash};
          if(!to){deleted++;return {deleteOne:{filter}};}
          matched++;
          return {replaceOne:{filter,replacement:to}};
        });
        const result=await db.collection(name).bulkWrite(ops,{session});
        requireValue(result.matchedCount===matched&&result.deletedCount===deleted,'批次数据已变化，本次写入已撤销');
      }
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
  }finally{await session.endSession();}
}
async function main(){
  const [mode,input,backup]=process.argv.slice(2);
  requireValue(['check','plan','apply','rollback'].includes(mode)&&input,'用法：check|plan 快照，apply 快照 新备份路径，rollback 批次备份');
  const raw=JSON.parse(await readFile(input,'utf8'));
  const normalized=mode==='rollback'?null:normalizeSnapshot(raw);
  if(mode==='check'){console.log(JSON.stringify(normalized.counts));return;}
  const database=process.env.MONGODB_DB;
  requireValue(database&&process.env.MONGODB_URI,'需要目标库配置');
  const client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000});
  try{
    await client.connect();const db=client.db(database);
    const restore=await db.collection('restore_status').findOne({_id:'main'});
    requireValue(!restore||restore.status==='verified','目标库恢复尚未完成');
    if(mode==='rollback'){
      requireValue(raw.schema===1&&raw.database===database&&raw.checksum===digest(raw.changes),'批次备份不匹配');
      await applyChanges(db,client,raw.changes,true);
      console.log('批次已回退');return;
    }
    await addLinks(db,normalized.products,String(raw.completedAt||raw.retrievedAt).slice(0,10));
    const changes={table_order_groups:await changesFor(db,'table_order_groups',normalized.groups),table_order_products:await changesFor(db,'table_order_products',normalized.products)};
    const report={...normalized.counts,linked:normalized.products.filter(p=>p.beerId).length,changedProducts:changes.table_order_products.length,changedGroups:changes.table_order_groups.length};
    if(mode==='apply'&&(report.changedGroups||report.changedProducts)){
      requireValue(backup,'请指定新的私有批次备份文件路径');
      await writeFile(backup,JSON.stringify({schema:1,database,createdAt:new Date().toISOString(),checksum:digest(changes),changes}),{mode:0o600,flag:'wx'});
      await applyChanges(db,client,changes,false);
    }
    console.log(JSON.stringify(report));
  }finally{await client.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
