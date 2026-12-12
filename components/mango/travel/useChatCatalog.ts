"use client";

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { TravelLibrary } from './catalog';

const noSubscription = () => () => {};
const empty = () => null;

// Only the pictures are optional. Keep the cards and their actions mounted
// even if the catalog fails to download on a slow or interrupted connection.
export function useChatCatalog() {
  const [catalog, setCatalog] = useState<typeof import('./catalog')>();
  useEffect(() => {
    let active = true;
    void import('./catalog').then(async module => {
      if (!active) return;
      await module.ensureTravelCatalog();
      if (active) setCatalog(module);
    }).catch(() => { /* Leave the text and map icon in place. */ });
    return () => { active = false; };
  }, []);

  const library = useSyncExternalStore<TravelLibrary | null>(
    catalog?.subscribeCatalog ?? noSubscription,
    catalog?.getTravelLibrary ?? empty,
    empty,
  );
  return { library, catalog };
}
