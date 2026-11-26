import { normalizeEvidence, classificationLabel } from './evidence.mjs';

const staticLabels = { introduction: '介绍', highlights: '看点', suggestedDuration: '建议停留', entrances: '入口', routes: '路线', suitability: '适合人群' };
const experienceLabels = { altitude: '海拔与高反', seasonality: '季节与月份', walkingIntensity: '步行强度', food: '餐饮补给', onTheGround: '实地体感与避坑' };
const planningLabels = { planningVisit: '游玩时长与时段', planningEntrancesOfficial: '排程入口', planningEntrancesEditorial: '排程入口', planningAccess: '基准车程与换乘' };
const fieldKinds = {
  introduction: 'identity', altitude: 'features', seasonality: 'best_time',
  walkingIntensity: 'transport', food: 'features', onTheGround: 'pitfall',
  planningVisit: 'best_time', planningEntrancesOfficial: 'transport', planningEntrancesEditorial: 'transport', planningAccess: 'transport',
};
const merge = (original, added) => normalizeEvidence({
  sources: [...new Map([...(original?.sources || []), ...added.sources].map(source => [source.id, source])).values()],
  facts: [...new Map([...(original?.facts || []), ...added.facts].map(fact =>
    [JSON.stringify([fact.kind, fact.text, fact.sourceIds]), fact])).values()],
});

function buildFact(profile, field, label, value, sources) {
  const source = sources.find(entry => entry.placeId === profile.placeId && entry.field === field);
  const category = classificationLabel(value.classification);
  return {
    kind: fieldKinds[field] || 'features',
    text: `${profile.name} · ${label}（${category}）：${value.value}`,
    quote: source ? value.value.slice(0, 500) : '',
    sourceIds: source ? [source.id] : [],
    status: source ? 'sourced' : 'unverified',
  };
}

function referencesFor(result) {
  const sources = (result.sources || []).filter(source => source.knowledgeCategory === 'static_profile');
  const facts = (result.profiles || []).flatMap(profile => [
    ...Object.entries(staticLabels).map(([field, label]) => buildFact(profile, field, label, profile.static[field], sources)),
    ...(profile.experience
      ? Object.entries(experienceLabels)
        .filter(([field]) => profile.experience[field] && profile.experience[field].value && profile.experience[field].value !== '未知')
        .map(([field, label]) => buildFact(profile, field, label, profile.experience[field], sources))
      : []),
    ...Object.entries(planningLabels).flatMap(([field, label]) => {
      const source = sources.find(entry => entry.placeId === profile.placeId && entry.field === field);
      if (!source || !source.excerpt) return [];
      return [buildFact(profile, field, label, { value: source.excerpt, classification: source.classification }, sources)];
    }),
  ]);
  return normalizeEvidence({ sources, facts });
}

function stripScenicCore(name = '') {
  return String(name || '')
    .trim()
    .replace(/^[（(][^）)]*[)）]/, '')
    .replace(/[（(][^）)]*[)）]$/g, '')
    .replace(/^[\p{Script=Han}]{2,4}(?:市|州|县|区)/u, '')
    .replace(/(?:国家级风景名胜区|风景名胜区|国家森林公园|国家地质公园|国家湿地公园|国家公园|风景区|旅游区|景区|度假区)/g, '')
    .trim();
}

function isSubSpotOfProfile(itemName = '', profileName = '', typicalHours = 0) {
  if (/(?:游客(?:服务)?中心|换乘中心|集散中心|售票(?:处|中心)|停车场)(?:[（(][^）)]*[)）])?$/.test(String(itemName || '').trim())) {
    return true;
  }
  if (!(Number(typicalHours) >= 4)) return false;
  const coreItem = stripScenicCore(itemName);
  const coreProfile = stripScenicCore(profileName);
  return coreProfile.length >= 2 && coreItem.length >= 2 && coreItem !== coreProfile && !coreProfile.includes(coreItem);
}

// References are added after a valid draft exists, even if the model skipped
// every knowledge tool. No web calls, knowledge imports or operational rules.
export async function attachItineraryProfiles(candidate, knowledgeService, { signal, onLookup = () => {}, accessByItemId = null } = {}) {
  if (!candidate.proposal) return candidate;
  const proposal = candidate.proposal, cache = new Map(), reports = [], summaries = new Map();
  const itemEvidence = {};
  const items = proposal.items.filter(item => item.type === 'place');
  for (let start = 0; start < items.length; start += 4) {
    await Promise.all(items.slice(start, start + 4).map(async item => {
      signal?.throwIfAborted();
      const city = item.cityName || item.location?.city || proposal.cityName || '';
      const name = [...new Set([item.name, item.placeQuery, item.location?.name].filter(Boolean))].join(' ');
      const key = `${city}\0${name}`;
      if (!cache.has(key)) cache.set(key, (async () => {
        let result;
        try {
          result = knowledgeService?.lookupScenicProfiles
            ? await knowledgeService.lookupScenicProfiles({ name, city }, signal)
            : { status: 'unavailable', sources: [], profiles: [] };
        } catch (error) {
          signal?.throwIfAborted();
          result = { status: 'unavailable', sources: [], profiles: [], error: error.message };
        }
        reports.push({ query: `${city} ${name}`.trim(), status: result.status, backend: 'local',
          method: 'local-static-profile-name', purpose: 'itinerary_references',
          ...(result.error ? { error: result.error } : {}) });
        onLookup(result);
        return result;
      })());
      const result = await cache.get(key);
      if (result.profiles?.length === 1) {
        if (result.geo) item.geo = result.geo;
        if (result.planning?.access && accessByItemId instanceof Map) {
          accessByItemId.set(item.id, result.planning.access);
        }
        const subSpot = isSubSpotOfProfile(item.name, result.profiles[0].name, result.planning?.visit?.typicalHours);
        if (result.planning && ((!subSpot && result.planning.visit) || result.planning.primaryEntrance)) {
          item.planning = {
            visit: subSpot ? null : (result.planning.visit ?? null),
            primaryEntrance: result.planning.primaryEntrance ?? null,
          };
        }
      } else if (!result.profiles?.length && result.geo) {
        item.geo = result.geo;
      }
      if (!result.profiles?.length) return;
      const reference = referencesFor(result);
      item.evidence = merge(item.evidence, reference);
      itemEvidence[item.id] = item.evidence;
      for (const profile of result.profiles) {
        const source = reference.sources.find(source => source.placeIds.includes(profile.placeId));
        if (!source) continue;
        const fact = reference.facts.find(fact => fact.sourceIds.includes(source.id));
        summaries.set(profile.placeId, { source, fact });
      }
    }));
  }
  // One representative source per stop in the reply; all six fields and their
  // sources remain attached to that stop's evidence, including unknowns.
  const summary = { sources: [...summaries.values()].map(entry => entry.source),
    facts: [...summaries.values()].flatMap(entry => entry.fact ? [entry.fact] : []) };
  candidate.evidence = merge(candidate.evidence, summary);
  proposal.evidence = merge(proposal.evidence, summary);
  if (candidate.proposalChange?.mode === 'patch') {
    candidate.proposalChange = { ...candidate.proposalChange,
      tripPatch: { ...candidate.proposalChange.tripPatch, evidence: proposal.evidence },
      referenceEvidence: itemEvidence };
  }
  candidate.searchReports = [...(candidate.searchReports || []), ...reports];
  return candidate;
}
