import { toolOutcome } from './agent-execution.mjs';

const titles = {
  search_train: '查询高铁和火车', search_flight: '查询航班', search_hotels: '飞猪挑酒店',
  search_web: '搜索网页', research_destination: '查找目的地资料', read_source: '阅读网页',
  search_travel_knowledge: '检索旅行资料', search_knowledge_places: '查找景点目录',
  lookup_place_facts: '核对景点信息', read_knowledge_source: '阅读已收录资料',
  search_places: '查询地图地点', get_route: '查询交通路线', get_weather: '查询天气',
  search_card_library: '查找景点卡片', search_material_library: '查找旅行素材',
  calculate_budget: '核算预算', remember_travel_sources: '收录公开资料',
  propose_itinerary: '检查行程草稿', propose_changes: '检查行程调整',
};
const short = (value, limit = 180) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const link = value => {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
};

// This is a public execution receipt, not the model message or raw tool payload.
// Only explicit query fields and a small projection of returned sources leave here.
export function beginActivity(id, tool, args, { source, from, to } = {}) {
  if (!titles[tool]) return null;
  let query = [args.city, args.query || args.name].map(value => short(value)).filter(Boolean).join(' · ');
  if (tool === 'read_source' || tool === 'read_knowledge_source') query = short(source?.title) || '读取资料正文';
  if (tool === 'get_route') query = [from?.name, to?.name].map(value => short(value)).filter(Boolean).join(' → ');
  if (tool === 'search_train' || tool === 'search_flight') query = `${short(args.origin)} → ${short(args.destination)} ${short(args.depDate)}`;
  return { id, tool, label: titles[tool], query, status: 'running', startedAt: Date.now(), sources: [] };
}

export function finishActivity(activity, result) {
  const outcome = toolOutcome(result);
  const status = result?.status === 'ambiguous' || outcome === 'complete' && result?.missing?.length ? 'partial' : outcome;
  const rows = Array.isArray(result?.research) ? result.research.flatMap(row => row.sources || row.results || [])
    : result?.sources?.length ? result.sources : result?.source ? [result.source] : result?.results || [];
  const mode = ['search_travel_knowledge', 'lookup_place_facts', 'read_knowledge_source'].includes(activity.tool) ? '本地资料'
    : activity.tool === 'read_source' ? '网页正文' : activity.tool === 'get_weather' ? '天气来源'
      : ['search_train', 'search_flight', 'search_hotels'].includes(activity.tool) ? '飞猪实时查询' : activity.tool === 'get_route' ? '路线来源' : '搜索结果';
  const unique = new Map();
  for (const row of rows) {
    const url = link(row.url);
    if (!url || unique.has(url)) continue;
    unique.set(url, { title: short(row.title, 200) || new URL(url).hostname, url, kind: mode,
      excerpt: short(row.excerpt || row.snippet || row.summary),
    });
  }
  const sources = [...unique.values()].slice(0, 8);
  const found = result?.places || result?.cards || result?.assets;
  const names = Array.isArray(found) ? found.map(row => short(row.name || row.title, 45)).filter(Boolean).slice(0, 4).join('、') : '';
  let summary = { complete: '已完成', empty: '本次未找到匹配结果', partial: '取得部分信息，仍有待核实项', unavailable: '本次查询未完成，相关信息待核实' }[status];
  if (status === 'complete') {
    if (activity.tool === 'read_source') summary = '已读取网页正文';
    else if (activity.tool === 'read_knowledge_source') summary = '已读取本地资料正文';
    else if (activity.tool === 'search_places') summary = `返回 ${found?.length || 0} 个候选地点${names ? `：${names}` : ''}`;
    else if (found) summary = `找到 ${found.length} 项${names ? `：${names}` : ''}`;
    else if (activity.tool === 'lookup_place_facts') summary = `返回 ${result.facts?.length || 0} 条资料记录，适用条件仍需核对`;
    else if (sources.length) summary = `返回 ${unique.size} 个来源`;
    else if (activity.tool === 'calculate_budget') summary = '已按输入金额完成核算';
    else if (activity.tool.startsWith('propose_')) summary = '本轮草稿检查通过，继续整理回复';
  }
  return { ...activity, status, summary, sources, finishedAt: Date.now(), ...(result?.cached ? { cached: true } : {}) };
}
