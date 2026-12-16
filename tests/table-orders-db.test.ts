import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Db, MongoClient } from 'mongodb'

assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname))
process.env.MONGODB_DB = 'taproom_table_order_test_'+randomUUID().replaceAll('-','')
const { getDb, getClient } = await import('../scripts/mongo.mjs')
const { actor, createSession, sessionCookie } = await import('../lib/auth')
const { changeTableOrder } = await import('../lib/table-orders')
const route = await import('../app/api/table-orders/route')
const catalog = await import('../app/api/table-order/catalog/route')
const db:Db = await getDb(), client:MongoClient = await getClient()
const origin = 'http://localhost:3000'
const cookies = new Map<string,string>()
function request(user:string, body?:unknown, query='', path='/api/table-orders') {
  return new Request(origin+path+query,{
    method:body?'POST':'GET',
    headers:{Cookie:cookies.get(user)||'',Host:'localhost:3000',Origin:origin,'Content-Type':'application/json'},
    ...(body?{body:JSON.stringify(body)}:{}),
  })
}
async function json(response:Response, status=200) {
  const body = await response.json()
  assert.equal(response.status,status,JSON.stringify(body))
  return body
}
try {
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner'})
  for (const id of ['developer1','developer2','owner','staff','password','supplier']) {
    await db.collection('users').insertOne({_id:id as any,username:id,role:id==='owner'?'admin':'staff',
      accountType:id.startsWith('developer')||id==='password'?'developer':'employee',mustChangePassword:id==='password',realm:id==='supplier'?'supplier':'employee'})
    cookies.set(id,sessionCookie(await createSession(id)).split(';')[0])
  }
  const dev = 'developer1'
  const imported = {action:'importTables',tables:[{area:'外摆区',name:'外摆01'},{area:'外摆区',name:'外摆01'}]}
  for (const [id,status] of [['',401],['staff',403],['owner',403],['supplier',401],['password',403]] as const) {
    await json(await route.GET(request(id)),status)
    await json(await route.POST(request(id,imported)),status)
    await json(await catalog.GET(request(id)),status)
  }
  const foreign = request(dev,imported)
  foreign.headers.set('Origin','https://foreign.invalid')
  await json(await route.POST(foreign),403)
  const post = async (body:unknown,status=200,user=dev) => json(await route.POST(request(user,body)),status)
  const table = await post(imported)
  assert.equal(table.added,1)
  assert.equal((await post(imported)).added,0)
  assert.equal((await post({...imported,tables:[{area:'外场',name:'外摆01'}]})).added,1)
  const tableId = table.tables[0].id, query = '?tableId='+tableId
  const view = async () => json(await route.GET(request(dev,undefined,query)))
  assert.deepEqual(await view(),{order:null,lastClosed:null})
  const product = (name:string,cents:number) => ({id:randomUUID(),version:0,name,groups:['测试菜单'],status:'active',variants:[{id:'single',name:'单份',priceCents:cents,available:true}]})
  const beer = product('标准杯',4500), food = product('小吃',1500)
  for (const body of [beer,food]) {
    const saved = await catalog.POST(request(dev,body,'','/api/table-order/catalog'))
    assert(saved.ok,await saved.clone().text())
  }
  const item = (p:typeof food,q:number) => ({productId:p.id,skuId:'single',quantity:q,unitPriceCents:p.variants[0].priceCents})
  const add = {action:'add',tableId,orderId:null,revision:0,requestId:randomUUID(),items:[item(beer,2),item(food,1)]}
  await post({...add,items:[{...item(beer,2),unitPriceCents:1}]},409)
  const created = (await post(add)).order
  assert.equal(created.totalCents,10500)
  assert.equal((await post(add)).order.id,created.id)
  await post({...add,items:[item(beer,1)]},409)
  assert.equal((await view()).order.revision,1)
  const next = {...add,items:[item(food,1)],orderId:created.id,revision:1,requestId:randomUUID()}
  const responses = await Promise.all([route.POST(request(dev,next)),route.POST(request('developer2',{...next,requestId:randomUUID()}))])
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409])
  assert.equal((await view()).order.totalCents,12000)
  const changedPrice = {...beer,version:1,variants:[{...beer.variants[0],priceCents:6600}]}
  assert((await catalog.POST(request(dev,changedPrice,'','/api/table-order/catalog'))).ok)
  const cancel = {action:'cancel',tableId,orderId:created.id,revision:2,lineId:created.lines[0].id,quantity:1,requestId:randomUUID()}
  const cancelled = (await post(cancel)).order
  assert.equal(cancelled.totalCents,7500)
  assert.equal(cancelled.lines[0].quantity,2)
  assert.equal(cancelled.lines[0].cancelled,1)
  assert.equal((await post(cancel)).order.totalCents,7500)
  const stale = await actor(request(dev))
  assert(stale?.isDeveloper)
  await db.collection('users').updateOne({_id:dev as any},{$set:{accountType:'employee'}})
  await assert.rejects(changeTableOrder(stale,{...cancel,requestId:randomUUID(),revision:3}),/仅开发人员/)
  await db.collection('users').updateOne({_id:dev as any},{$set:{accountType:'developer'}})
  const [a,b,c] = cancelled.lines
  const allocations = [
    {payer:'甲',items:[{lineId:a.id,quantity:1},{lineId:b.id,quantity:1}]},
    {payer:'乙',items:[{lineId:c.id,quantity:1}]},
  ]
  const close = {action:'close',tableId,orderId:created.id,revision:3,requestId:randomUUID(),payments:allocations}
  await post({...close,payments:allocations.slice(0,1)},400)
  const closed = (await post(close)).order
  assert.equal(closed.paymentStatus,'unconfirmed')
  assert.equal(closed.status,'closed')
  assert.deepEqual(closed.payments.map((payment:{sumCents:number})=>payment.sumCents),[6000,1500])
  assert.equal((await post(close)).order.revision,4)
  assert.equal((await view()).order,null)
  assert.equal((await view()).lastClosed.id,created.id)
  assert.equal(await db.collection('table_order_requests').countDocuments({action:'cancel'}),1)
  assert.equal(await db.collection('kegs').countDocuments(),0)
  assert.equal(await db.collection('tap_sessions').countDocuments(),0)
  const second = (await post({...add,items:[item(food,1)],requestId:randomUUID()})).order
  assert.notEqual(second.id,created.id)
  assert.equal((await view()).lastClosed.totalCents,7500)
  console.log('桌单权限、事务内身份撤销、增量导入、规格价格快照、并发、重试、单杯撤单、按明细分账及再次开台通过')
} finally {
  await db.dropDatabase()
  await client.close()
}
