'use client';
import type {CatalogRow} from '@/lib/catalog';
import {imageSearchDirections} from '@/lib/catalog-image-directions';

export default function CatalogImageDirections({row}:{row:CatalogRow}){
 const directions=imageSearchDirections(row);if(!directions.length)return null;
 return <section className="catalog-image-directions" aria-label="建议图片搜索的方向">
  <h4>建议图片搜索的方向</h4>
  <p>自动候选仅作参考。也可打开以下页面找图，核对酒款、版本与清晰度后，再上传或确认保存。</p>
  <div className="catalog-image-direction-links">{directions.map(direction=><a href={direction.url} key={direction.url} target="_blank" rel="noopener noreferrer"><strong>{direction.label} ↗</strong><span>{direction.note}</span>{direction.kind!=='search'&&<small>{new URL(direction.url).hostname}</small>}</a>)}</div>
 </section>;
}
