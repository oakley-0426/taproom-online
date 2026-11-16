import { createHash, randomUUID } from 'node:crypto'
import type { ClientSession, Db } from 'mongodb'
import { authorizedTransaction, PermissionError, type AuthorizedActor } from './authorization'
import type { OrderLine, OrderPayment, OrderTable, TableOrder } from './table-order-types'
import { lookupOrderSku } from './table-order-catalog'

type TableDoc = { _id: string; name: string; area: string; activeId: string | null; lastClosedId?: string; batchId: string }
type OrderDoc = TableOrder & { _id: string }
type Receipt = { _id: string; fingerprint: string; actorId: string; actorName: string; orderId: string; revision: number; at: string; action: string; cancelled?: {lineId: string; quantity: number} }
type DatabaseRecord = Record<string, unknown>
export class TableOrderError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
function conflict(message = '桌单已更新，请刷新本桌后核对并重试'): never {
  throw new TableOrderError(message, 409)
}
export function assertOrderingDeveloper(user: AuthorizedActor | null): asserts user is AuthorizedActor {
  if (!user) throw new TableOrderError('请先登录', 401)
  if (user.mustChangePassword || !user.isDeveloper) throw new PermissionError('仅开发人员可访问点单')
}
function record(value: unknown): DatabaseRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TableOrderError('提交内容格式不正确')
  return value as DatabaseRecord
}
function label(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new TableOrderError('名称或编号无效')
  }
  return value.trim()
}
function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new TableOrderError('数量、售价或版本无效')
  return value
}
function list(value: unknown, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new TableOrderError('明细数量超出范围')
  return value
}
const hash = (parts: unknown) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const tables = (db: Db) => db.collection<TableDoc>('table_order_tables')
const orders = (db: Db) => db.collection<OrderDoc>('table_orders')
const receipts = (db: Db) => db.collection<Receipt>('table_order_requests')
const comparison = new Intl.Collator('zh-CN', { numeric: true })
export async function listOrderTables(db: Db, session?: ClientSession): Promise<OrderTable[]> {
  const rows = await tables(db).find({}, { session }).toArray()
  return rows.map(row => ({ id: row._id, name: row.name, area: row.area, open: !!row.activeId }))
    .sort((a,b) => comparison.compare(a.area,b.area) || comparison.compare(a.name,b.name))
}
function publicOrder(doc: OrderDoc): TableOrder {
  const { _id, ...order } = doc
  return order
}
export async function getTableOrders(db: Db, tableId: string, session: ClientSession) {
  const table = await tables(db).findOne({ _id: label(tableId,128) }, { session })
  if (!table) throw new TableOrderError('桌号不存在',404)
  const rows = await orders(db).find({ _id: { $in: [table.activeId,table.lastClosedId].filter((id): id is string => !!id) } }, { session }).toArray()
  const find = (id: string | null | undefined) => {
    const doc = rows.find(row => row._id === id)
    return doc ? publicOrder(doc) : null
  }
  return { order: find(table.activeId), lastClosed: find(table.lastClosedId) }
}
export async function importOrderTables(user: AuthorizedActor, input: unknown) {
  assertOrderingDeveloper(user)
  const rows = new Map<string,{area:string;name:string}>()
  for (const raw of list(input,1,1000)) {
    const row = record(raw), area = label(row.area,80), name = label(row.name,80)
    rows.set(hash([area,name]),{area,name})
  }
  const batchId = randomUUID()
  return authorizedTransaction(user,[],'tableOrder.importTables',batchId,{count:rows.size},async(db,session,fresh) => {
    assertOrderingDeveloper(fresh)
    const result = await tables(db).bulkWrite([...rows].map(([_id,row]) => ({
      updateOne: { filter:{_id}, update:{ $setOnInsert:{...row,activeId:null,batchId} }, upsert:true },
    })), { session })
    return { tables:await listOrderTables(db,session), added:result.upsertedCount, batchId }
  })
}
type ItemRequest = { productId: string; skuId: string; quantity: number; unitPriceCents: number }
function parseItem(raw: unknown): ItemRequest {
  const row = record(raw)
  return { productId:label(row.productId,250), skuId:label(row.skuId,250), quantity:integer(row.quantity,1,999), unitPriceCents:integer(row.unitPriceCents,0,999999999) }
}
function parsePayment(raw: unknown) {
  const row = record(raw)
  return { payer:label(row.payer,80), items:list(row.items,1,2000).map(rawItem => {
    const item = record(rawItem)
    return {lineId:label(item.lineId,128), quantity:integer(item.quantity,1,999)}
  }) }
}
function parseAction(body: DatabaseRecord) {
  switch(body.action) {
    case 'add': return { action:'add' as const, items:list(body.items,1,100).map(parseItem) }
    case 'cancel': return { action:'cancel' as const,lineId:label(body.lineId,128),quantity:integer(body.quantity,1,999) }
    case 'close': return {action:'close' as const,payments:list(body.payments,0,100).map(parsePayment)}
    default: throw new TableOrderError('未知桌单操作')
  }
}
function allocate(order: TableOrder, payments: ReturnType<typeof parsePayment>[]): OrderPayment[] {
  const available = new Map(order.lines.map(line => [line.id, { remaining:line.quantity-line.cancelled, price:line.unitPriceCents }]))
  if (!payments.length) {
    const items = [...available].filter(([,v]) => v.remaining>0).map(([lineId,v]) => ({lineId,quantity:v.remaining}))
    return items.length ? [{payer:'整桌',items,sumCents:order.totalCents}] : []
  }
  const result = payments.map(payment => {
    let sumCents = 0
    for (const item of payment.items) {
      const line = available.get(item.lineId)
      if (!line || item.quantity > line.remaining) throw new TableOrderError('分账数量超出本桌有效明细')
      line.remaining -= item.quantity
      sumCents += item.quantity * line.price
    }
    return {...payment,sumCents}
  })
  if ([...available.values()].some(line => line.remaining !== 0)) throw new TableOrderError('请分配本桌全部有效明细')
  return result
}
export async function changeTableOrder(user: AuthorizedActor, body: DatabaseRecord) {
  assertOrderingDeveloper(user)
  const change = parseAction(body)
  const tableId = label(body.tableId,128), requestId = label(body.requestId,128)
  const revision = integer(body.revision,0,Number.MAX_SAFE_INTEGER)
  const orderId = body.orderId === null ? null : label(body.orderId,128)
  const fingerprint = hash([tableId,orderId,revision,change])
  const key = hash([user.id,requestId])
  return authorizedTransaction(user,[],'tableOrder.'+change.action,tableId,{},async(db,session,fresh) => {
    assertOrderingDeveloper(fresh)
    const previous = await receipts(db).findOne({_id:key},{session})
    if (previous) {
      if (previous.fingerprint !== fingerprint) conflict('同一提交编号已用于不同操作')
      const doc = await orders(db).findOne({_id:previous.orderId},{session})
      if (!doc) throw new TableOrderError('桌单记录不完整',500)
      return {order:publicOrder(doc)}
    }
    const table = await tables(db).findOne({_id:tableId},{session})
    if (!table) throw new TableOrderError('桌号不存在',404)
    if (table.activeId !== orderId) conflict()
    const at = new Date().toISOString()
    const id = orderId ?? randomUUID()
    const order:OrderDoc | null = orderId ? await orders(db).findOne({_id:orderId},{session}) : {
      _id:id,id,tableId,revision:0,openedAt:at,closedAt:null,status:'open',paymentStatus:'unconfirmed',lines:[],payments:[],totalCents:0,
    }
    if (!order || order.revision !== revision || order.status !== 'open' || (!orderId && change.action !== 'add')) conflict()
    if (change.action === 'add') {
      if (order.lines.length+change.items.length > 2000) throw new TableOrderError('单桌最多保留 2000 条明细')
      for (const item of change.items) {
        const sku = await lookupOrderSku(db,session,item.productId,item.skuId)
        if (!sku || sku.unitPriceCents!==item.unitPriceCents) conflict('商品已改价、下架或售罄，请刷新菜单核对')
        const line:OrderLine = {...item, ...sku, id:randomUUID(),cancelled:0,addedAt:at,addedBy:fresh.name}
        order.lines.push(line)
      }
    } else if (change.action === 'cancel') {
      const line = order.lines.find(item => item.id===change.lineId)
      if (!line || change.quantity>line.quantity-line.cancelled) conflict('可撤数量已变化，请刷新核对')
      line.cancelled += change.quantity
    } else {
      order.payments = allocate(order,change.payments)
      order.status = 'closed'
      order.closedAt = at
    }
    order.totalCents = order.lines.reduce((total,line) => total+(line.quantity-line.cancelled)*line.unitPriceCents,0)
    order.revision++
    if (!orderId) {
      await orders(db).insertOne(order,{session})
      await tables(db).updateOne({_id:tableId},{$set:{activeId:id}},{session})
    } else {
      await orders(db).replaceOne({_id:id},order,{session})
      if (order.status==='closed') await tables(db).updateOne({_id:tableId},{$set:{activeId:null,lastClosedId:id}},{session})
    }
    await receipts(db).insertOne({_id:key,fingerprint,actorId:fresh.id,actorName:fresh.name,at,orderId:id,revision:order.revision,action:change.action,
      ...(change.action==='cancel'?{cancelled:{lineId:change.lineId,quantity:change.quantity}}:{})},{session})
    return {order:publicOrder(order)}
  })
}
