'use client';

import {useState} from 'react';
import Image from 'next/image';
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
  if (!showImage && compact) return null;

  return <span className="board-artwork" aria-hidden="true">
    {showImage ? <Image src={image} alt="" width={48} height={49}
      unoptimized={!image.startsWith('/brand/')} draggable={false} onError={() => setFailed(image)}/>
      : <span>{beer?.name.slice(0, 1) || '—'}</span>}
  </span>;
}
