import {catalogSourceUrl} from './catalog-source-url';
export type NameEvidence={field:'beerName'|'beerEnglishName'|'brewery'|'breweryEnglishName';value:string;url:string;quote:string};
/** Preserve a mixed order line intact. Only a source-backed model identity can split it. */
export function sourceNameEvidence(identity:{name?:unknown;chineseName?:unknown;brewery?:unknown;breweryChineseName?:unknown},sources:{url:string;snippet:string}[]):NameEvidence[]{
 const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,' ').toLocaleLowerCase().trim();
 const result:NameEvidence[]=[];
 for(const [kind,raw] of [['name',identity.name],['name',identity.chineseName],['brewery',identity.brewery],['brewery',identity.breweryChineseName]] as const){
  if(typeof raw!=='string'||!raw.trim()||raw.length>500)continue;const value=raw.trim(),needle=normalize(value);
  const source=sources.find(item=>catalogSourceUrl(item.url)&&normalize(item.snippet).includes(needle));if(!source)continue;
  const text=source.snippet.replace(/\s+/g,' '),at=text.toLocaleLowerCase().indexOf(value.toLocaleLowerCase()),quote=text.slice(Math.max(0,at-60),Math.max(0,at-60)+Math.min(1500,value.length+180));
  const latin=/[A-Za-z]/.test(value)&&!/[\u4e00-\u9fff]/.test(value),field:NameEvidence['field']=kind==='name'?(latin?'beerEnglishName':'beerName'):(latin?'breweryEnglishName':'brewery');
  if(!result.some(item=>item.field===field&&item.value===value))result.push({field,value,url:source.url,quote});
 }
 return result;
}
