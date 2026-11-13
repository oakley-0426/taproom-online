import Image from 'next/image';
import {Package} from 'lucide-react';
import type {Beer} from '@/lib/domain';
export const beerArtwork:Record<string,string>={
 'fixed-normal':'/brand/normal-people.jpg',
 'fixed-chat':'/brand/conversations.jpg',
};
export function BrandLogo({className=''}:{className?:string}){return <div className={'brand-logo '+className}><Image src="/brand/naughty-monkey-logo.png" width={1024} height={956} sizes="(max-width:700px) 480px, 600px" alt="顽啤猴 Naughty Monkey" priority/></div>;}
export function BeerArtwork({beer,className='',fallback=false}:{beer?:Beer;className?:string;fallback?:boolean}){const src=beer&&(beer.catalog?.['7']||beer.imageUrl||beerArtwork[beer.id]);if(!src&&!fallback)return null;return <span className={'beer-art '+className}>{src?<Image unoptimized={src.startsWith('/api/')||src.startsWith('https://')} src={src} width={300} height={300} sizes="(max-width:700px) 120px, 180px" alt={`${beer!.name}酒标`}/>:<Package size={24} aria-hidden="true"/>}</span>;}
