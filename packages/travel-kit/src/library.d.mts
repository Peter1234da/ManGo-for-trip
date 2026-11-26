import type { CanvasAsset, CanvasCard, CanvasTripItem, CanvasMode } from './canvas.mjs';
import type { TripItem } from './editor.mjs';
export interface Region { id: string; name: string; kind: 'province' | 'city'; parentId: string | null }
export interface TravelAsset extends CanvasAsset {
  path?: string | null; regionIds: string[]; placeId?: string; generic?: boolean;
  transportMode?: CanvasMode; mealType?: 'breakfast' | 'main' | 'snack' | 'drink'; dishName?: string | null;
}
export interface PlaceCard extends CanvasCard {
  placeId: string; profilePlaceId?: string | null; title: string; cityName: string; cityId: string; provinceId: string;
  assetId: string | null; aliases: string[]; tags: string[]; description?: string;
  location?: TripItem['location'];
}
export interface TravelCatalog { schemaVersion: 1; regions: Region[]; cards: PlaceCard[]; assets: TravelAsset[] }
export interface TravelLibrary {
  getCard(id: string): PlaceCard | null;
  getAsset(id: string): TravelAsset | null;
  findCards(options?: { query?: string; regionId?: string; tags?: string[] }): PlaceCard[];
  findAssets(options?: { query?: string; regionId?: string; category?: TravelAsset['category']; status?: 'ready' | 'planned' | 'all'; includeGeneric?: boolean }): TravelAsset[];
  resolveItem(item: CanvasTripItem): { card: PlaceCard | null; asset: TravelAsset | null };
  transport(mode: CanvasMode): TravelAsset | null;
  regions(): Region[];
  registerRegion(record: Region): void;
  registerAsset(record: Partial<TravelAsset> & { id: string }): TravelAsset;
  registerCard(record: Partial<PlaceCard> & { id: string }): PlaceCard;
  createVisit(cardId: string, target: { id: string; day: number; period?: 0 | 1 | 2 }): TripItem;
  exportCatalog(): TravelCatalog;
}
export function mergeTravelCatalogs(base?: TravelCatalog, ...extras: TravelCatalog[]): TravelCatalog;
export function createTravelLibrary(options?: { catalog?: TravelCatalog; extraCatalogs?: TravelCatalog[]; assetBaseUrl?: string }): TravelLibrary;
export function assetPresentation(asset: TravelAsset | null): null | {
  kind: 'image' | 'sprite'; src: string; alt: string; style: Record<string, string>;
};
