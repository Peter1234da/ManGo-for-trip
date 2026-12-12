import { yunnanCards } from './yunnan.mjs';
import { createTravelLibrary } from '../../packages/travel-kit/src/library.mjs';
import { rankDocuments } from './local-retrieval.mjs';
export const materialLibrary = createTravelLibrary({ assetBaseUrl: '/travel-assets' });
// The photographs belong to these exact places. Selection and recommendation
// copy come from the Agent; this module only exposes the available assets.
const photoCards = [
  ...yunnanCards,
  { id: 'zhuhai', city: 'zhuhai', cityName: '珠海', title: '香炉湾的海风', label: '珠海 · 香炉湾', placeName: '香炉湾', imageKey: 'zhuhai', description: '珠海的海边，沿着情侣路吹海风散步。', tags: ['海边', '散步', '城市', '放松'] },
  { id: 'zhaoqing', city: 'zhaoqing', cityName: '肇庆', title: '星湖边的慢日子', label: '肇庆 · 星湖', placeName: '星湖', imageKey: 'zhaoqing', description: '肇庆的湖光山色，湖边散步很放松。', tags: ['湖边', '山水', '散步', '放松'] },
  { id: 'huizhou', city: 'huizhou', cityName: '惠州', title: '西湖边坐一下午', label: '惠州 · 西湖', placeName: '惠州西湖', imageKey: 'huizhou', description: '城里的一片湖，适合坐下来慢慢待一个下午。', tags: ['湖边', '城市', '散步', '放松'] },
  { id: 'yangshuo', city: 'yangshuo', cityName: '阳朔', title: '把下午留给山水', label: '阳朔 · 遇龙河', placeName: '遇龙河', imageKey: 'yangshuo', description: '阳朔的田园山水，沿河骑车或坐竹筏都好。', tags: ['河边', '山水', '乡野', '放松'] },
  { id: 'beihai', city: 'beihai', cityName: '北海', title: '银滩上，什么也不赶', label: '北海 · 银滩', placeName: '北海银滩', imageKey: 'beihai', description: '细白的沙滩和海，什么也不用赶。', tags: ['海边', '沙滩', '放松'] },
];

export const cardLibrary = Object.freeze(materialLibrary.findCards().map(card => {
  const photo = photoCards.find(item => item.id === card.id);
  const asset = card.assetId ? materialLibrary.getAsset(card.assetId) : null;
  const hasReadyPhoto = Boolean(asset?.status === 'ready' && asset?.kind === 'photo' && asset?.src);
  return {
    ...card,
    city: card.cityId,
    placeName: card.name,
    label: `${card.cityName} · ${card.name}`,
    imageKey: hasReadyPhoto ? card.id : null,
    ...photo,
    knowledgePlaceId: null,
    asset,
  };
}));

const limitOf = input => Math.max(1, Math.min(40, Math.floor(Number(input.limit) || 12)));
function ranked(records, query, limit, toText) {
  if (!query?.trim()) return records.slice(0, limit);
  const byId = new Map(records.map(record => [record.id, record]));
  return rankDocuments(records.map(record => ({ id: record.id, content: toText(record) })), query, { limit, perSource: 1 })
    .map(result => ({ ...byId.get(result.id), score: result.score }));
}

async function linkKnowledgePlaces(cards, knowledgeService) {
  if (!knowledgeService) return cards;
  return Promise.all(cards.map(async card => {
    if (card.profilePlaceId) {
      const direct = await knowledgeService.resolveKnowledgePlace({ placeId: card.profilePlaceId });
      if (direct.place) return { ...card, knowledgePlaceId: direct.place.id };
    }
    const matches = new Map();
    for (const name of new Set([card.name, ...card.aliases])) {
      const match = await knowledgeService.resolveKnowledgePlace({ city: card.cityName, name });
      if (match.place) matches.set(match.place.id, match.place);
      for (const candidate of match.candidates || []) matches.set(candidate.id, candidate);
    }
    return { ...card, knowledgePlaceId: matches.size === 1 ? matches.keys().next().value : null };
  }));
}

export async function searchCardLibrary(input = {}, knowledgeService) {
  const matching = new Set(materialLibrary.findCards({ regionId: input.city?.replace(/市$/, '') || input.regionId, tags: input.tags || [] }).map(card => card.id));
  const candidates = cardLibrary.filter(card => matching.has(card.id));
  if (input.prioritize) {
    const named = card => [card.name, ...(card.aliases || [])].some(name => name.length >= 2 && input.prioritize.includes(name));
    candidates.sort((a, b) => Number(named(b)) - Number(named(a)));
  }
  const cards = ranked(candidates, input.query, limitOf(input), card => [card.name, card.title, card.description, ...card.aliases, ...card.tags].join(' '));
  return {
    status: cards.length ? 'ok' : 'empty', cards: await linkKnowledgePlaces(cards, knowledgeService), total: matching.size,
    note: '本地景点卡目录；id 用作推荐 catalogId 或行程 cardId，knowledgePlaceId 用于精确知识查询，两者不是高德 poiId。asset 为 null 的卡没有照片。描述是素材文案，不是已核实事实；不得借图代表其他地点，开放和价格另查。',
  };
}

export function searchMaterialLibrary(input = {}) {
  const assets = materialLibrary.findAssets({ regionId: input.city?.replace(/市$/, '') || input.regionId, category: input.category, includeGeneric: true });
  const filtered = assets.filter(asset => !input.transportMode || asset.transportMode === input.transportMode);
  const results = ranked(filtered, input.query, limitOf(input), asset => [asset.name, asset.dishName, asset.transportMode, asset.category, asset.note].filter(Boolean).join(' '));
  return { status: results.length ? 'ok' : 'empty', assets: results, total: filtered.length,
    note: '仅返回 ready 素材，src 是本地网页路径。foodAssetId 使用餐饮素材 id；sprite 素材需按 sprite 裁切。插画非实拍，不能证明店铺、价格或实时班次；素材来源/授权见 attribution，事实来源见 factualSources。' };
}

export async function libraryStatus(knowledgeService) {
  const data = materialLibrary.exportCatalog();
  return { status: 'ready', backend: 'local', cards: cardLibrary.length, photoCards: cardLibrary.filter(card => card.imageKey).length,
    assets: data.assets.length, readyAssets: data.assets.filter(asset => asset.status === 'ready').length,
    categories: Object.fromEntries([...new Set(data.assets.map(asset => asset.category))].map(category => [category, data.assets.filter(asset => asset.category === category).length])),
    regions: data.regions, knowledgeLinkedCards: (await linkKnowledgePlaces(cardLibrary, knowledgeService)).filter(card => card.knowledgePlaceId).length };
}
