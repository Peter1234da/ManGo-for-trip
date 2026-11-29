"use client";
import { useEffect, useState } from 'react';
import { useTravel } from './TravelProvider';

const cache = new Map<string, string[]>();

/** 按名字从高德取这家的照片（最多 3 张），和已有的合在一起去重；enabled=false 时不去查。 */
export function usePlacePhotos(name: string, city: string, existing: string[] = [], enabled = true) {
  const travel = useTravel(), key = `${name}|${city}`;
  const [found, setFound] = useState<{ key: string; photos: string[] } | null>(null);
  useEffect(() => {
    if (!enabled || !name) return;
    if (cache.has(key)) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ name, ...(city ? { city } : {}) });
    travel.request<{ photos: string[] }>(`/api/places/photos?${params}`, { signal: controller.signal })
      .then(result => { const photos = Array.isArray(result?.photos) ? result.photos : []; cache.set(key, photos); setFound({ key, photos }); })
      .catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- travel.request 每次渲染都是新函数，不能作为依赖。
  }, [key, enabled]);
  const photos = cache.get(key) || (found?.key === key ? found.photos : []);
  return [...new Set([...existing.filter(Boolean), ...(enabled ? photos : [])])];
}
