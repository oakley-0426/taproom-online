import { actor, sameOrigin } from '@/lib/auth'
import { PermissionError } from '@/lib/authorization'
import { readBoundedJson, RequestInputError } from '@/lib/request-security'
import { assertOrderingDeveloper, changeTableOrder, getTableOrders, importOrderTables, listOrderTables, TableOrderError } from '@/lib/table-orders'
import { getDb, getClient } from '@/scripts/mongo.mjs'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const reply = (body:unknown, status=200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}})
function failure(error:unknown) {
  if (error instanceof PermissionError || error instanceof RequestInputError || error instanceof TableOrderError) return reply({message:error.message},error.status)
  return reply({message:'暂时无法处理桌单，请保留输入并重试'},503)
}
export async function GET(request:Request) {
  try {
    const user = await actor(request)
    assertOrderingDeveloper(user)
    const db = await getDb(), tableId = new URL(request.url).searchParams.get('tableId')
    let result
    if (tableId === null) {
      result = {tables:await listOrderTables(db)}
    } else {
      const session = (await getClient()).startSession()
      try {
        result = await session.withTransaction(() => getTableOrders(db,tableId,session), {readConcern:{level:'snapshot'}})
      } finally { await session.endSession() }
    }
    const fresh = await actor(request)
    assertOrderingDeveloper(fresh)
    if (fresh.authSessionId !== user.authSessionId || fresh.permissionVersion !== user.permissionVersion) throw new PermissionError()
    return reply(result)
  } catch(error) { return failure(error) }
}
export async function POST(request:Request) {
  try {
    if (!sameOrigin(request)) throw new PermissionError('来源不匹配')
    const user = await actor(request)
    assertOrderingDeveloper(user)
    const body = await readBoundedJson(request,512*1024)
    return reply(body.action==='importTables' ? await importOrderTables(user,body.tables) : await changeTableOrder(user,body))
  } catch(error) { return failure(error) }
}
