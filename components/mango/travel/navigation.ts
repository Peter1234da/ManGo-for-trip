import type { Trip, TripItem } from './types';
import { isMapLocation } from './CanvasKit';

// AMap URI modes: https://lbs.amap.com/api/uri-api/guide/travel/route
// An external route opens from the user's location; no trip origin is invented.
const routes: Record<string, { mode: string; label: string; note?: string }> = {
  walk: { mode: 'walk', label: '步行导航' },
  car: { mode: 'car', label: '驾车导航' },
  taxi: { mode: 'car', label: '查看驾车路线', note: '这是驾车路线，尚未叫车。' },
  bus: { mode: 'bus', label: '查看公交路线' },
  metro: { mode: 'bus', label: '查看公交 / 地铁路线' },
  bicycle: { mode: 'ride', label: '查看骑行路线', note: '高德骑行路线需要在手机端打开。' },
};
type NavigationLink = { url: string; label: string; note?: string };

export function navigationForItem(trip: Trip | null, item: TripItem): NavigationLink | null {
  const place = item.location;
  if (!place || !isMapLocation(place)) return null;
  const legs = (trip?.extras?.connections || []).filter(value => {
    if (!value || typeof value !== 'object') return false;
    const connection = value as { fromId?: string; toId?: string; category?: string };
    const from = trip?.items.find(candidate => candidate.id === connection.fromId);
    return connection.toId === item.id && from?.day === item.day && !['context', 'same_place'].includes(connection.category || '');
  }) as { mode?: string; category?: string }[];
  const leg = legs.find(value => value.category === 'road') || legs[0];
  const route = leg?.mode ? routes[leg.mode] : undefined;
  // 高德在国外没有导航，国外的点交给谷歌地图（当地最常用，手机上会直接打开地图 App）。
  if (place.source === 'osm') {
    const google = { walk: 'walking', car: 'driving', taxi: 'driving', bus: 'transit', metro: 'transit', bicycle: 'bicycling' }[leg?.mode || ''];
    const url = new URL(google ? 'https://www.google.com/maps/dir/' : 'https://www.google.com/maps/search/');
    url.searchParams.set('api', '1');
    if (google) { url.searchParams.set('destination', `${place.lat},${place.lng}`); url.searchParams.set('travelmode', google); }
    else url.searchParams.set('query', `${place.lat},${place.lng}`);
    return { url: url.href, label: google ? (route?.label || '查看路线') : '在谷歌地图查看地点', ...(route?.note && google ? { note: route.note.replace('高德', '谷歌地图') } : {}) };
  }
  // Unknown, overnight and intercity tickets have no matching URI route mode.
  // Open the actual destination rather than silently choosing walking/driving.
  const url = new URL(route ? 'https://uri.amap.com/navigation' : 'https://uri.amap.com/marker');
  if (route) {
    url.searchParams.set('to', `${place.lng},${place.lat},${place.name || item.name}`);
    url.searchParams.set('mode', route.mode);
  } else {
    url.searchParams.set('position', `${place.lng},${place.lat}`);
    url.searchParams.set('name', place.name || item.name);
  }
  url.searchParams.set('src', 'mango');
  url.searchParams.set('coordinate', 'gaode');
  url.searchParams.set('callnative', '1');
  return { url: url.href, label: route?.label || '在高德查看地点', ...(route?.note ? { note: route.note } : {}) };
}
