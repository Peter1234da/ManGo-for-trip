"use client";

import { useMemo, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { useChatCatalog } from './useChatCatalog';
import type { CanvasTripItem } from './CanvasKit';
import type { Trip } from './types';

export function TripCover({ trip, children }: { trip: Trip; children: ReactNode }) {
  const { library } = useChatCatalog();
  // Use only this trip's own photos. The itinerary and link work while these load.
  const photos = useMemo(() => {
    const urls = new Set<string>();
    for (const item of trip.items) {
      if (typeof item.photoUrl === 'string' && item.photoUrl) urls.add(item.photoUrl);
      else if (library) {
        try {
          const asset = library.resolveItem(item as CanvasTripItem).asset;
          if (asset?.kind === 'photo' && asset.src) urls.add(asset.src);
        } catch { /* An unavailable asset leaves the stop without a cover photo. */ }
      }
      if (urls.size === 3) break;
    }
    return [...urls];
  }, [trip, library]);

  return <div className={`mg-trip-preview__photos mg-trip-preview__photos--${!library && !photos.length ? 'loading' : photos.length}`}>
    {photos.length ? photos.map(src => <img key={src} src={src} alt="" loading="lazy" decoding="async" draggable={false}/>) : <Icon name="map" size={28}/>}
    {children}
  </div>;
}
