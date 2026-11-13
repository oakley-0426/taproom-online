// Only authenticated library downloads and HTTPS sources may be linked as evidence.
export function catalogSourceUrl(value:string){
 if(/^\/api\/catalog\/files\/[a-f0-9]{64}(?:#chunk-\d+)?$/.test(value))return value;
 try{return new URL(value).protocol==='https:'?value:'';}catch{return '';}
}
