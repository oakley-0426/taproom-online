import {NextResponse,type NextRequest} from 'next/server';
import {applicationCsp} from './lib/security-headers';

export function proxy(request:NextRequest){
 const nonce=Buffer.from(crypto.randomUUID()).toString('base64');
 const csp=applicationCsp(nonce,process.env.NODE_ENV==='development');
 const headers=new Headers(request.headers);
 // Always replace caller supplied nonce/CSP. Next uses this CSP to stamp its scripts.
 headers.set('x-nonce',nonce);headers.set('Content-Security-Policy',csp);
 const response=NextResponse.next({request:{headers}});
 response.headers.set('Content-Security-Policy',csp);
 response.headers.set('Cache-Control','private, no-store');
 return response;
}
// Supplier HTML has a separate, stricter external-script-only policy. APIs keep their file sandbox policies.
export const config={matcher:['/((?!api(?:/|$)|supplier(?:/|$)|_next/|.*\\.[^/]+$).*)']};
