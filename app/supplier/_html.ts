import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
export const supplierHtmlHeaders={
  'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store, max-age=0',
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-src 'self' about:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Robots-Tag':'noindex, nofollow',
};
export async function supplierHtml(name:'login'|'account'|'intake'){
  const html=await readFile(join(process.cwd(),'supplier-web',name+'.html'),'utf8');
  return new Response(html,{headers:supplierHtmlHeaders});
}
export function supplierRedirect(path:'/supplier'|'/supplier/login'|'/supplier/account'){
  return new Response(null,{status:303,headers:{Location:path,'Cache-Control':'no-store'}});
}
export function supplierUnavailable(){return new Response('供应商入口暂时无法连接，请稍后重试。',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});}
