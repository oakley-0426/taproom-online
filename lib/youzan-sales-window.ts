export type SalesSourceKind = 'orders' | 'refunds';
type Range = {start:string;end:string;dataStart?:string;dataEnd?:string;observedAt:string};
export type SalesWindow = {
  day:string; start:string; end:string; dataStart?:string; dataEnd?:string;
  ordersAt?:string|null; refundsAt?:string|null;
  sources?:Partial<Record<SalesSourceKind,Range>>;
};

export function salesSourceWindow(window: SalesWindow, source: SalesSourceKind): Range | null {
  const saved=window.sources?.[source];
  if(saved)return saved;
  const observedAt=source==='orders'?window.ordersAt:window.refundsAt;
  if(!observedAt)return null;
  const {start,end,dataStart,dataEnd}=window;
  return {start,end,...(dataStart?{dataStart}:{}),...(dataEnd?{dataEnd}:{}),observedAt};
}
