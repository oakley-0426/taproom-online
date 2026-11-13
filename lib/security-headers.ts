export const commonSecurityHeaders=[
 {key:'X-Content-Type-Options',value:'nosniff'},
 {key:'X-Frame-Options',value:'DENY'},
 {key:'Referrer-Policy',value:'no-referrer'},
 {key:'Permissions-Policy',value:'camera=(self), microphone=(self), geolocation=()'},
 {key:'X-Robots-Tag',value:'noindex, nofollow'},
];
export function applicationCsp(nonce:string,development=false){
 if(!/^[A-Za-z0-9+/=_-]{16,100}$/.test(nonce))throw Error('Invalid CSP nonce');
 return `default-src 'self'; script-src 'self' 'nonce-${nonce}'${development?" 'unsafe-eval'":''}; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' data: blob:; connect-src 'self' blob:${development?' ws: wss:':''}; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self' blob: about:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
}
