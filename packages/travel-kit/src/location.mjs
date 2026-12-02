/** 能放上地图的坐标只有两种：国内用高德（GCJ-02），国外用 OpenStreetMap（WGS-84）。
 *  国外没有坐标偏移，高德海外底图用的就是 WGS-84，所以两种都能直接画在同一张图上。
 *  判断「这个地点有没有定好位」一律走这里，不要在别处再写 source/crs 的比较（有测试守着）。 */
const KINDS = { amap: 'GCJ-02', osm: 'WGS-84' };

export function isMapLocation(value) {
  return !!value && typeof value === 'object' && Object.hasOwn(KINDS, value.source) && KINDS[value.source] === value.crs
    && Number.isFinite(value.lng) && Number.isFinite(value.lat) && Math.abs(value.lng) <= 180 && Math.abs(value.lat) <= 90;
}

/** 高德能算路线、能开高德导航的，只有高德自己的地点。 */
export function isAmapLocation(value) {
  return isMapLocation(value) && value.source === 'amap';
}

export function mapLocationKind(source) {
  return Object.hasOwn(KINDS, source) ? { source, crs: KINDS[source] } : null;
}
