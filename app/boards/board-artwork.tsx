'use client';

import {useState} from 'react';
import Image from 'next/image';
import {Beer} from 'lucide-react';
import type {BoardBeer} from '@/lib/board-overview';
import {beerArtwork} from '../brand';

export default function BoardArtwork({beer, fixedId, compact = false}: {
  beer?: BoardBeer | null;
  fixedId?: string;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const image = beer?.imageUrl || beerArtwork[beer?.id || fixedId || ''];
  const showImage = image && image !== failed;


  return <span className={'board-artwork'+(compact?' is-compact':'')} aria-hidden="true">
    {showImage ? <Image src={image} alt="" width={48} height={49}
      unoptimized={!image.startsWith('/brand/')} draggable={false} onError={() => setFailed(image)}/>
      : <Beer size={compact?16:22} aria-hidden="true"/>}
  </span>;
}
