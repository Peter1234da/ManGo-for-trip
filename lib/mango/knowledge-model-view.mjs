// What the model reads from knowledge tools. The full result (profiles, facts,
// sources with factChecks) stays with the agent for source registration and
// claim checking; the model only needs each place's field excerpts once, keyed
// by the source id it must cite. Before this view the same field text appeared
// five to eight times per result (profile template, source excerpt, fact text,
// fact quote, search content, plus top-level copies), so two searches could
// push one model round past 200k tokens.

const fieldOf = id => /^ksp-.+-([A-Za-z]+)$/.exec(String(id || ''))?.[1] || null;

function labelOf(source) {
  const parts = String(source.title || '').split('｜');
  return parts.length >= 2 ? parts[1] : (fieldOf(source.id) || source.title || '');
}

function entry(source) {
  return {
    id: source.id,
    label: labelOf(source),
    ...(source.classificationLabel ? { cls: source.classificationLabel } : {}),
    excerpt: source.excerpt || '',
  };
}

function dynamicEntry(source) {
  return {
    id: source.id,
    title: source.title,
    url: source.url,
    ...(source.classificationLabel ? { cls: source.classificationLabel } : {}),
    ...(source.excerpt ? { excerpt: String(source.excerpt).slice(0, 200) } : {}),
  };
}

function placeBrief(place) {
  if (!place) return null;
  return {
    id: place.id || place.placeId,
    name: place.name,
    ...(place.city ? { city: place.city } : {}),
    ...(place.district ? { district: place.district } : {}),
  };
}

function isProfileSource(source) {
  return source?.knowledgeCategory === 'static_profile' || /^ksp-/.test(String(source?.id || ''));
}

function groupByPlace(sources) {
  const byPlace = new Map();
  for (const source of sources || []) {
    if (!isProfileSource(source) || !source.excerpt) continue;
    const placeId = source.placeIds?.[0] || source.placeId || '';
    if (!byPlace.has(placeId)) byPlace.set(placeId, []);
    byPlace.get(placeId).push(entry(source));
  }
  return byPlace;
}

function visitBrief(planning) {
  const visit = planning?.visit;
  if (!visit) return undefined;
  return { minHours: visit.minHours, typicalHours: visit.typicalHours, maxHours: visit.maxHours };
}

const passthroughKeys = ['status', 'error', 'query', 'date', 'queryDate', 'requiresLiveQuery', 'dynamicQueryStatus', 'note', 'outsideCity', 'moreCandidates'];

function common(result) {
  const out = {};
  for (const key of passthroughKeys) if (result[key] !== undefined && result[key] !== null && result[key] !== '') out[key] = result[key];
  if (Array.isArray(result.candidates) && result.candidates.length) out.candidates = result.candidates.slice(0, 20).map(placeBrief);
  if (Array.isArray(result.missingProfiles) && result.missingProfiles.length) out.missingProfiles = result.missingProfiles.slice(0, 20).map(placeBrief);
  if (Array.isArray(result.missing) && result.missing.length) out.missing = result.missing;
  if (Array.isArray(result.needsReview) && result.needsReview.length) out.needsReview = result.needsReview;
  return out;
}

function lookupModelView(result) {
  if (!result || typeof result !== 'object') return result;
  const sources = Array.isArray(result.sources) ? result.sources : [];
  const facts = sources.filter(source => isProfileSource(source) && source.excerpt).map(entry);
  const dynamic = sources.filter(source => !isProfileSource(source)).map(dynamicEntry);
  const visit = visitBrief(result.planning);
  return {
    ...common(result),
    ...(result.place ? { place: placeBrief(result.place) } : {}),
    ...(visit ? { visitHours: visit } : {}),
    facts,
    ...(dynamic.length ? { dynamicSources: dynamic } : {}),
  };
}

function searchModelView(result) {
  if (!result || typeof result !== 'object') return result;
  const byPlace = groupByPlace(result.sources);
  const rows = Array.isArray(result.results) ? result.results : [];
  const seen = new Set();
  const places = [];
  for (const row of rows) {
    const place = row.place || (row.profile ? { id: row.profile.placeId, name: row.profile.name } : null);
    const id = place?.id || row.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const visit = visitBrief(row.planning || row.profile?.planning);
    places.push({
      ...placeBrief({ ...place, id }),
      ...(row.matchType ? { matchType: row.matchType } : {}),
      ...(visit ? { visitHours: visit } : {}),
      facts: byPlace.get(id) || [],
    });
  }
  // Sources whose place did not come back as a result row (e.g. read chunks).
  for (const [placeId, facts] of byPlace) {
    if (!seen.has(placeId)) places.push({ id: placeId || null, facts });
  }
  return { ...common(result), places };
}

export function knowledgeModelView(toolName, result) {
  if (!result || typeof result !== 'object' || result.error && !result.sources) return result;
  if (toolName === 'lookup_place_facts') return lookupModelView(result);
  if (toolName === 'search_travel_knowledge') return searchModelView(result);
  return result;
}
