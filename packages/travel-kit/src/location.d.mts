export type MapLocationSource = 'amap' | 'osm';
export type MapLocation = { source: MapLocationSource; crs: 'GCJ-02' | 'WGS-84'; lng: number; lat: number };
export function isMapLocation(value: unknown): value is MapLocation;
export function isAmapLocation(value: unknown): value is MapLocation & { source: 'amap'; crs: 'GCJ-02' };
export function mapLocationKind(source: unknown): { source: MapLocationSource; crs: 'GCJ-02' | 'WGS-84' } | null;
