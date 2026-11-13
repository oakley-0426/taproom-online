import type {PosterBox,PosterTemplate} from './poster-renderer';
export type PosterRasterLayer=PosterBox&{name:string;image:string;sourcePath?:string};
export type PosterLayerManifest={layers:PosterRasterLayer[]};
export type PosterLayerEdit={hidden?:boolean;opacity?:number;offsetX?:number;offsetY?:number};
export type PosterLayerEdits=Record<string,PosterLayerEdit>;
export function validPosterLayerEdits(value:unknown):value is PosterLayerEdits{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.entries(value).every(([key,l])=>/^\d+(?:\/\d+)*$/.test(key)&&!!l&&typeof l==='object'&&(l.hidden===undefined||typeof l.hidden==='boolean')&&['opacity','offsetX','offsetY'].every(k=>l[k]===undefined||(typeof l[k]==='number'&&Number.isFinite(l[k])&&(k==='opacity'?l[k]>=0&&l[k]<=1:Math.abs(l[k])<=(k==='offsetX'?2250:3855)))));
}
export function validPosterLayers(value:unknown,templateId:string):value is PosterLayerManifest{
 const data=value as PosterLayerManifest;
 return !!data&&Array.isArray(data.layers)&&data.layers.length>0&&data.layers.length<=100&&data.layers.every(l=>typeof l.name==='string'&&new RegExp(`^/posters/layers/${templateId}/[0-9]+\\.webp$`).test(l.image)&&[l.x,l.y,l.width,l.height].every(Number.isInteger)&&l.x>=0&&l.y>=0&&l.width>0&&l.height>0&&l.x+l.width<=2250&&l.y+l.height<=3855);
}
const cache=new Map<string,Promise<PosterLayerManifest>>();
export function loadPosterLayers(template:PosterTemplate){
 const url=template.layerManifest;if(!url)return Promise.reject(Error('此模板尚未准备分层素材'));
 if(!cache.has(url)){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);cache.set(url,fetch(url,{signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('分层素材加载失败');const data=await response.json();if(!validPosterLayers(data,template.sourceTemplateId??template.id))throw Error('模板分层数据错误');return data;}).catch(e=>{cache.delete(url);throw Error(e.name==='AbortError'?'分层素材加载超时，请重试':e.message);}).finally(()=>clearTimeout(timer)));}
 return cache.get(url)!;
}
export function posterLayerName(layer:PosterRasterLayer,index:number){const n=layer.name.split(' · ').at(-1)??'';return /^(?:<|图层)/.test(n)?`原稿图形 ${String(index+1).padStart(2,'0')}`:n;}
