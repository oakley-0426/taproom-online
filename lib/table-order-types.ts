export type OrderTable = { id: string; name: string; area: string; open: boolean }
export type OrderLine = {
  id: string
  productId: string
  skuId: string
  name: string
  spec: string
  unitPriceCents: number
  quantity: number
  cancelled: number
  addedAt: string
  addedBy: string
}
export type OrderAllocation = { lineId: string; quantity: number }
export type OrderPayment = { payer: string; items: OrderAllocation[]; sumCents: number }
export type TableOrder = {
  id: string
  tableId: string
  revision: number
  status: 'open' | 'closed'
  paymentStatus: 'unconfirmed'
  lines: OrderLine[]
  totalCents: number
  payments: OrderPayment[]
  openedAt: string
  closedAt: string | null
}
