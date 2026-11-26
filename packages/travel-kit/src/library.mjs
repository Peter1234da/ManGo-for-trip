import { seedCatalog } from './seed.mjs';
import travelPhotosCatalog from '../../../data/travel-photos/catalog.json' with { type: 'json' };

const clone = value => structuredClone(value);
const clean = value => String(value ?? '').trim().toLocaleLowerCase();
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
};

/** Merge one or more supplemental travel catalogs into a base catalog without mutating inputs. */
export function mergeTravelCatalogs(base = seedCatalog, ...extras) {
  const regions = new Map();
  const cards = new Map();
  const assets = new Map();
  for (const part of [base, ...extras]) {
    if (!part) continue;
    for (const row of part.regions || []) if (row?.id && !regions.has(row.id)) regions.set(row.id, row);
    for (const row of part.cards || []) if (row?.id && !cards.has(row.id)) cards.set(row.id, row);
    for (const row of part.assets || []) if (row?.id && !assets.has(row.id)) assets.set(row.id, row);
  }
  return {
    schemaVersion: base?.schemaVersion ?? 1,
    regions: [...regions.values()],
    cards: [...cards.values()],
    assets: [...assets.values()],
  };
}

/** A catalogue is separate from an itinerary. Registering a card never adds a visit. */
export function createTravelLibrary({ catalog, extraCatalogs, assetBaseUrl } = {}) {
  const baseCatalog = catalog ?? seedCatalog;
  const extras = extraCatalogs ?? (catalog === undefined ? [travelPhotosCatalog] : []);
  const data = clone(extras.length ? mergeTravelCatalogs(baseCatalog, ...extras) : baseCatalog);
  if (data.schemaVersion !== 1) throw new Error('不支持的素材目录版本。');
  const regions = new Map(data.regions.map(row => [row.id, row]));
  const cards = new Map(data.cards.map(row => [row.id, row]));
  const assets = new Map(data.assets.map(row => [row.id, row]));

  function regionId(value) {
    if (!value) return null;
    if (regions.has(value)) return value;
    return [...regions.values()].find(row => clean(row.name) === clean(value))?.id || null;
  }
  function isWithin(actual, requested) {
    const seen = new Set();
    while (actual && !seen.has(actual)) {
      if (actual === requested) return true;
      seen.add(actual); actual = regions.get(actual)?.parentId;
    }
    return false;
  }
  function regionMatch(ids, requested, includeGeneric = false) {
    if (!requested) return true;
    const wanted = regionId(requested);
    if (!wanted) return false;
    return ids.some(id => isWithin(id, wanted)) || (includeGeneric && !ids.length);
  }
  function presentAsset(asset) {
    if (!asset) return null;
    const result = clone(asset);
    result.src = result.status === 'ready'
      ? (assetBaseUrl && result.path ? assetBaseUrl.replace(/\/$/, '') + '/' + result.path : result.src || null)
      : null;
    return freeze(result);
  }
  function getAsset(id) { return presentAsset(assets.get(id)); }
  function readyAsset(id) { const a = getAsset(id); return a?.status === 'ready' && a.src ? a : null; }
  function getCard(id) { const c = cards.get(id); return c ? freeze(clone(c)) : null; }
  function findCards({ query = '', regionId: requested, tags = [] } = {}) {
    const q = clean(query);
    return [...cards.values()].filter(card =>
      regionMatch([card.cityId], requested) && tags.every(tag => card.tags?.includes(tag)) &&
      (!q || clean([card.name, card.title, card.cityName, ...card.aliases, ...card.tags].join(' ')).includes(q))
    ).map(card => freeze(clone(card)));
  }
  function findAssets({ query = '', regionId: requested, category, status = 'ready', includeGeneric = false } = {}) {
    return [...assets.values()].filter(asset =>
      (!category || asset.category === category) && (status === 'all' || asset.status === status) &&
      (regionMatch(asset.regionIds, requested, includeGeneric) ||
        (!!requested && !!regionId(requested) && asset.regionIds.some(id => isWithin(regionId(requested), id)))) &&
      (!query || clean([asset.name, asset.dishName, asset.transportMode].join(' ')).includes(clean(query)))
    ).map(presentAsset);
  }

  function resolveItem(item) {
    const rawRegion = item.cityId || item.cityName || item.location?.city;
    // Strip municipal suffixes only for matching existing catalogue cities.
    const city = regionId(rawRegion) || regionId(String(rawRegion || '').replace(/市$/, ''));
    const sameCity = card => !rawRegion || (city && isWithin(card.cityId, city));
    let card = item.type === 'place' && item.cardId ? cards.get(item.cardId) : null;
    if (card && (!sameCity(card) || (item.placeId && item.placeId !== card.placeId))) card = null;
    if (!card && item.type === 'place' && item.placeId) card = [...cards.values()].find(row => row.placeId === item.placeId && sameCity(row));
    if (!card && item.type === 'place' && !item.placeId) {
      const names = [item.placeQuery, item.location?.name, item.name].filter(Boolean).map(clean);
      const matches = [...cards.values()].filter(row => sameCity(row) &&
        [row.name, ...row.aliases].some(name => names.includes(clean(name))));
      if (matches.length === 1) card = matches[0];
    }
    if (card) {
      const image = readyAsset(card.assetId);
      // A lake photograph cannot silently become a particular pier photograph.
      return { card: getCard(card.id), asset: image?.placeId === card.placeId ? image : null };
    }
    if (item.type === 'place') return { card: null, asset: null };
    if (item.type === 'food') {
      const selected = readyAsset(item.foodAssetId);
      const valid = selected?.category === 'food' && (selected.generic ||
        (!!city && selected.regionIds.some(id => isWithin(city, id))));
      return { card: null, asset: valid ? selected : readyAsset('motif-meal') };
    }
    const generic = item.activityKind === 'stay' ? 'stay'
      : item.type === 'wake' ? 'wake' : item.activityKind === 'coffee' ? 'coffee' : null;
    return { card: null, asset: generic ? readyAsset('motif-' + generic) : null };
  }

  function registerAsset(record) {
    const merged = { ...clone(assets.get(record.id) || {}), ...clone(record) };
    if (!merged.id || !merged.name || !['ready', 'planned'].includes(merged.status) ||
        !['photo', 'illustration'].includes(merged.kind) ||
        !['place', 'food', 'transport', 'activity', 'decoration'].includes(merged.category)) {
      throw new Error('素材需要稳定编号、名称、类型和制作状态。');
    }
    merged.regionIds ||= [];
    if (!Array.isArray(merged.regionIds) || merged.regionIds.some(id => !regions.has(id))) throw new Error('素材地域未登记。');
    if (merged.status === 'ready' && !merged.src && !(merged.path && assetBaseUrl)) throw new Error('成品素材需要真实可访问的图片地址。');
    if (merged.status === 'ready' && merged.category === 'food' && !merged.generic &&
        (!merged.regionIds.length || !merged.dishName)) throw new Error('当地美食成品需要地域和具体菜名。');
    if (merged.category === 'place' && !merged.placeId) throw new Error('景点图片需要绑定具体地点。');
    assets.set(merged.id, merged);
    return getAsset(merged.id);
  }
  function registerCard(record) {
    const merged = { ...clone(cards.get(record.id) || {}), ...clone(record) };
    if (!merged.id || !merged.placeId || !merged.name || !regions.has(merged.cityId)) throw new Error('景点卡需要稳定编号、地点和已登记城市。');
    if (merged.assetId) {
      const asset = assets.get(merged.assetId);
      if (!asset || asset.category !== 'place' || asset.placeId !== merged.placeId) throw new Error('卡片图片必须属于同一景点。');
    }
    merged.aliases ||= []; merged.tags ||= []; merged.title ||= merged.name;
    merged.cityName ||= regions.get(merged.cityId).name;
    merged.provinceId ||= regions.get(merged.cityId).parentId;
    cards.set(merged.id, merged);
    return getCard(merged.id);
  }
  function registerRegion(record) {
    if (!record.id || !record.name || !['province', 'city'].includes(record.kind) ||
        (record.parentId && !regions.has(record.parentId)) || record.id === record.parentId) throw new Error('请先登记有效的上级地域。');
    if (record.parentId && isWithin(record.parentId, record.id)) throw new Error('地域不能循环关联。');
    regions.set(record.id, clone(record));
  }
  function createVisit(cardId, { id, day, period = 1 } = {}) {
    const card = cards.get(cardId);
    if (!card || !id || !Number.isInteger(day) || day < 0 || ![0, 1, 2].includes(period)) throw new Error('加入行程需要景点卡、独立活动编号和日期。');
    return { id, name: card.name, type: 'place', day, period, time: '', cardId: card.id, placeId: card.placeId,
      cityId: card.cityId, cityName: card.cityName, placeQuery: card.name,
      ...(card.location ? { location: clone(card.location) } : {}) };
  }

  return Object.freeze({ getCard, getAsset, findCards, findAssets, resolveItem, registerAsset, registerCard, registerRegion, createVisit,
    regions: () => freeze(clone([...regions.values()])),
    transport: mode => presentAsset([...assets.values()].find(a => a.category === 'transport' && a.transportMode === mode && a.status === 'ready')),
    exportCatalog: () => clone({ schemaVersion: 1, regions: [...regions.values()], cards: [...cards.values()], assets: [...assets.values()] }),
  });
}

/** Style values for an <img> or a clipped sprite element; no HTML is generated. */
export function assetPresentation(asset) {
  if (!asset || asset.status !== 'ready' || !asset.src) return null;
  if (!asset.sprite) return { kind: 'image', src: asset.src, alt: asset.name, style: { objectFit: 'contain' } };
  const { columns, rows, index } = asset.sprite;
  return { kind: 'sprite', src: asset.src, alt: asset.name, style: {
    backgroundImage: `url(${JSON.stringify(asset.src)})`, backgroundRepeat: 'no-repeat',
    backgroundSize: `${columns * 100}% ${rows * 100}%`,
    backgroundPosition: `${columns > 1 ? (index % columns) * 100 / (columns - 1) : 0}% ${rows > 1 ? Math.floor(index / columns) * 100 / (rows - 1) : 0}%`,
  } };
}
