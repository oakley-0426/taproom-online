// NextRequest normalizes loopback URLs to localhost. The browser's original
// authority is retained in Host, so compare Origin against that authority.
import {publicApplicationOrigin,trustedPublicProxy,privateSupplierProxy} from './request-security';
export function sameOrigin(r: Request): boolean {
  const origin = r.headers.get('origin');
  if (!origin) return false;
  try {
    if(process.env.APP_PUBLIC_ORIGIN){
      const publicOrigin=publicApplicationOrigin();
      // Explicit public deployment never falls back to caller-provided Host/protocol.
      return (!!publicOrigin&&origin===publicOrigin.origin&&trustedPublicProxy(r))||privateSupplierProxy(r);
    }
    const transport = new URL(r.url);
    const authority = r.headers.get('host') || transport.host;
    const target = new URL(`${transport.protocol}//${authority}`);
    if (target.host !== authority) return false;
    const loopback = (h: string) => ['localhost', '127.0.0.1', '[::1]'].includes(h);
    // A rewritten loopback request must still target a loopback Host. This
    // rejects foreign Host values rather than treating them as trusted proxies.
    if (target.hostname !== transport.hostname &&
        !(loopback(target.hostname) && loopback(transport.hostname)) &&
        !(loopback(transport.hostname) && target.origin === process.env.APP_LAN_ORIGIN)) return false;
    const source = new URL(origin);
    return source.origin === origin && source.origin === target.origin;
  } catch {
    return false;
  }
}
