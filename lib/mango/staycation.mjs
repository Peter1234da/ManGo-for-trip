// 微度假：酒店本身就是目的地。团团排这类行程时，先从飞猪挑预算内的好酒店，
// 再围绕酒店里的体验（泳池、SPA、下午茶、景观房、酒店餐厅）排一两天，周边只做可选。
import { createHash } from 'node:crypto';
import { createModelSession } from './model-provider.mjs';

const STAY_WORDS = /微度假|staycation|好酒店|围绕酒店|酒店(?:里|内)?(?:躺|度假|放松|宅)|度假(?:酒店|村)|住一晚|酒店套餐/i;

/** 用户这趟是不是“住一晚好酒店”式的微度假。 */
export function isStaycation(text) {
  return STAY_WORDS.test(String(text || ''));
}

/** 从原话里读出点名的酒店（「」或“”里的名字）和每晚预算。 */
export function readStayRequest(text) {
  const words = String(text || '');
  const named = [...words.matchAll(/[「“"]([^」”"\n]{2,40}(?:酒店|宾馆|度假村|山居|庄园|民宿|客栈|别墅|饭店|行馆|旅馆|安缦|悦榕庄|[A-Za-z]{3,}))[」”"]/g)].at(-1)?.[1] || '';
  const budgetMatch = [...words.matchAll(/(?:预算|每晚|一晚|价位)[^\d\n]{0,6}(\d{3,5})|(\d{3,5})\s*(?:元|块)?\s*(?:以内|以下|左右|上下)/g)].at(-1);
  const budget = budgetMatch ? Number(budgetMatch[1] || budgetMatch[2]) : null;
  return { hotel: named.trim(), budget: budget && budget >= 100 && budget <= 50000 ? budget : null };
}

/**
 * Staycation 的预算说清楚了没有：说了「每晚多少」或「不设上限」才算；只说「预算 1500」又住两晚以上时，
 * 分不清是一晚还是总价，要先问。住一晚时总价就是一晚的价。
 */
export function stayBudgetKnown(text, nights = null) {
  const words = String(text || '');
  if (/不设上限|不限预算|预算不限|多少都行|预算随意/.test(words)) return true;
  if (/(?:每晚|一晚|每天)[^\d\n]{0,6}\d{3,5}|\d{3,5}\s*(?:元|块)?\s*(?:\/|每|一)\s*晚/.test(words)) return true;
  return Boolean(readStayRequest(words).budget) && !(nights?.count > 1);
}
export const STAY_BUDGET_ASK = '预算想按每晚多少来挑？说个大概就行，我按这个档位去找。';
export const STAY_BUDGET_CHOICES = ['每晚 800 以内', '每晚 1500 以内', '每晚 3000 以内', '不设上限'];

const clip = (value, max) => { const s = String(value ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '…' : s; };

/** 一家飞猪酒店 → 可引用的来源，价格只代表查询时。 */
export function hotelSource(hotel, queriedAt) {
  if (!hotel.link) return null;
  const id = `flyai-hotel-${createHash('sha256').update(`${hotel.id}\0${queriedAt}`).digest('hex').slice(0, 20)}`;
  const excerpt = `${hotel.name}${hotel.category ? `（${hotel.category}）` : ''}${hotel.district ? `，${hotel.district}` : ''}${hotel.priceLabel ? `，查询时 ${hotel.priceLabel}/晚` : ''}${hotel.rating ? `，评分 ${hotel.rating}` : ''}${hotel.review ? `，住客说“${hotel.review}”` : ''}。价格仅代表查询时结果，未预订。`;
  return { id, title: `飞猪酒店：${hotel.name}`, siteName: '飞猪实时查询', url: hotel.link, provider: 'flyai', sourceType: 'operator', isCurrent: true, queriedAt, collectedAt: queriedAt, excerpt };
}

/** 资料包里的一家酒店：只留排程和讲述用得上的。 */
export function compactHotel(hotel, sourceId = null, poiId = null) {
  return {
    ...(hotel.photos?.[0] ? { photo: hotel.photos[0] } : {}),
    name: hotel.name, star: hotel.category || '', price: hotel.priceLabel || '', rating: hotel.rating, review: clip(hotel.review, 60),
    nearby: hotel.district || '', address: clip(hotel.address, 60), ...(hotel.brand ? { brand: hotel.brand } : {}),
    ...(hotel.renovated ? { renovated: hotel.renovated } : {}), poiId, sourceIds: sourceId ? [sourceId] : [],
  };
}

/** 用户点名的酒店排第一；没点名就按飞猪返回顺序（预算内从贵到便宜）。 */
export function rankHotels(places, named = '') {
  const want = String(named || '').replace(/[（(].*$/, '').trim();
  if (!want) return places;
  const hit = places.find(place => place.name.includes(want) || want.includes(place.name.replace(/[（(].*$/, '')));
  return hit ? [hit, ...places.filter(place => place !== hit)] : places;
}

export const STAY_INTAKE_NOTE = '这趟是“住一晚好酒店”式的微度假：酒店本身就是目的地，出发地默认就是这座城市，风格和节奏代码已按酒店度假、轻松处理，不要再问。没说住几晚就按一晚两天；只问还缺的目的地或入住日期；suggestions 用“这周六入住，住一晚”这样的说法。';

export const STAY_SCHEDULE_NOTE = `这趟是“住一晚好酒店”的微度假，酒店本身就是目的地，下面几条优先于上面的通用规则：
- 从 pack.hotels 里选第一家作为这趟的核心酒店（用户点名的已经排在第一）。第1天下午放一张 place 卡入住：name 用酒店名，poiId 用它的 poiId（为空就留空），time 写怎么入住、先去看哪儿。
- 每天的主体是酒店里的体验：泳池、SPA、温泉、下午茶、行政酒廊、景观房看日落夜景、酒店餐厅晚餐、慢慢吃早餐、花园散步、健身或瑜伽课。只写 pack.hotelFacts 或酒店评价里有依据的设施；没查到的设施不编，改成“在房间泡个澡看景”“睡到自然醒慢慢吃早餐”这类不依赖设施的安排。酒店里的体验用 rest 卡（name 写成“泳池放空”“露台看日落”这样的短名），在酒店里吃的每一顿（晚饭、第二天的早餐、下午茶）都用 food 卡（name 写餐厅或“酒店里慢慢吃早餐”），都不填 poiId。
- 周边只做可选：整趟最多一两处离酒店近的地方（pack.places 里挑），放在第一天入住前或最后一天退房后，time 里写明“想出门再去”。
- 最后一天上午留给一张早餐 food 卡和退房（退房写成 rest 卡；leave、arrive 只用于 pack.transport 里的城际车次，本地住一晚不要用），中午前后结束；不要把每天塞满，中间留空本身就是这趟的意义。`;

export const STAY_NARRATE_NOTE = '这趟是“住一晚好酒店”的微度假。开头一两句说这趟围绕哪家酒店、为什么选它（结合位置、评价和预算），价格只说“飞猪查询时每晚多少起，还没预订”；定稿里有备选酒店时，末尾顺口提一两家备选和它们的价位。逐天写的时候重点讲在酒店里怎么过，周边地点说明是可选的。';

/** 定稿里给讲述看的酒店那几行。 */
export function hotelLines(hotels) {
  if (!hotels?.length) return [];
  const [main, ...rest] = hotels;
  const line = hotel => `${hotel.name}${hotel.star ? `（${hotel.star}）` : ''}${hotel.price ? `，飞猪查询时 ${hotel.price}/晚` : ''}${hotel.nearby ? `，${hotel.nearby}` : ''}${hotel.review ? `，住客说“${hotel.review}”` : ''}`;
  return [`这趟住：${line(main)}；价格只代表查询时，还没预订`, ...(rest.length ? [`备选酒店：${rest.slice(0, 2).map(line).join('；')}`] : [])];
}

/** 首页「这次想怎么过」：用户点的心情 → 飞猪酒店搜索的关键词。 */
export const STAY_MOODS = Object.freeze({ 泡汤放空: '温泉', 看山看水: '度假', 下午茶美食: '度假', 带娃玩水: '亲子', 纪念日: '度假' });

/** 套餐标题里有没有这家酒店：只认这家名字里别家没有的四字片段，免得同一片区的两家酒店串了套餐。 */
export function packageFor(hotel, packages, others = [], city = '') {
  const core = name => String(name || '').replace(/[（(].*$/, '').replace(city, '');
  const windows = name => { const text = core(name); return Array.from({ length: Math.max(0, text.length - 3) }, (_, i) => text.slice(i, i + 4)); };
  const shared = new Set(others.filter(other => other.name !== hotel.name).flatMap(other => windows(other.name)));
  const own = windows(hotel.name).filter(piece => !shared.has(piece) && !/^(?:度假|酒店|温泉|宾馆)/.test(piece));
  return own.length ? packages.find(item => own.some(piece => item.title.includes(piece))) || null : null;
}

async function askModel(model, system, input, tool) {
  const session = createModelSession(model.resolved, model.key);
  const payload = await session.complete([{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }],
    [{ type: 'function', function: tool }], model.signal, 'auto', { thinking: false, toolName: tool.name });
  const call = (payload.message?.tool_calls || []).find(item => item.function?.name === tool.name);
  return call ? JSON.parse(call.function.arguments || '{}') : null;
}

const PICK_TOOL = { name: 'pick_hotels', description: '从候选里挑三家，并写理由。', parameters: { type: 'object', additionalProperties: false, required: ['picks'], properties: {
  picks: { type: 'array', maxItems: 3, items: { type: 'object', additionalProperties: false, required: ['id', 'reason'], properties: {
    id: { type: 'string', description: '候选的 id，原样抄。' },
    reason: { type: 'string', description: '一句话，35 字以内：这家为什么适合这次心情，再说一个真实短处（比如离市区远）。不重复价格和星级，只用候选里给的信息。' },
  } } },
} } };

/** 团团从飞猪候选里挑三家，每家一句带长短处的理由；模型不可用时按飞猪顺序取前三家、不写理由。 */
export async function pickStayHotels({ places, mood = '', budget = null, model }) {
  const pool = places.slice(0, 8);
  let picks = [];
  try {
    const out = model ? await askModel(model, '你是团团，帮用户挑周末住一晚的好酒店。从候选里挑最合这次心情的三家，按推荐顺序排。理由像朋友说话，不编候选里没有的设施和数字。',
      { mood: mood || '没说', budgetPerNight: budget, candidates: pool.map(p => ({ id: p.id, name: p.name, star: p.category, near: p.district, address: p.address, price: p.priceLabel, review: p.review })) }, PICK_TOOL) : null;
    picks = (out?.picks || []).filter(pick => pool.some(p => p.id === pick.id)).slice(0, 3);
  } catch { picks = []; }
  if (!picks.length) picks = pool.slice(0, 3).map(p => ({ id: p.id, reason: '' }));
  return picks.map(pick => ({ ...pool.find(p => p.id === pick.id), reason: clip(pick.reason, 60) }));
}

const PROFILE_TOOL = { name: 'hotel_profile', description: '交出这家酒店的住、玩、吃、避坑。', parameters: { type: 'object', additionalProperties: false, required: ['stay', 'play', 'eat', 'avoid'], properties: {
  stay: { type: 'string', description: '选什么房、什么朝向楼层，40 字内；资料没有就留空。' },
  play: { type: 'string', description: '泳池、SPA、温泉、活动等能玩的和开放时段，50 字内。' },
  eat: { type: 'string', description: '早餐、下午茶、值得吃的餐厅，40 字内。' },
  avoid: { type: 'string', description: '一两条住客真实槽点或限制（离市区远、季节关闭、要预约），40 字内。' },
  deal: { type: 'string', description: '有套餐时一句话说值不值、适合几个人；没有套餐留空。' },
} } };

/** 酒店详情：搜两组网页原文，模型拆成住、玩、吃、避坑；只用资料里写了的。 */
export async function stayHotelProfile({ hotel, city, pkg = null, model, search }) {
  const queries = [`${hotel} 泳池 SPA 早餐 设施`, `${hotel} 入住体验 住客评价 缺点`];
  const found = await Promise.all(queries.map(query => search(query).catch(() => ({ results: [] }))));
  const sources = found.flatMap(result => result?.results || []).filter(row => row?.url).slice(0, 8);
  const notes = sources.map(row => ({ title: clip(row.title, 40), text: clip(row.content || row.excerpt || row.snippet || row.summary || '', 900) })).filter(row => row.text);
  let profile = null;
  try {
    profile = notes.length && model ? await askModel(model, '把下面关于这家酒店的网页资料，按住、玩、吃、避坑整理成短句。只写资料里明确写了的，没写的那一项留空；不写价格。',
      { hotel, city, package: pkg ? { title: pkg.title, price: pkg.price } : null, notes }, PROFILE_TOOL) : null;
  } catch { profile = null; }
  const pick = key => clip(profile?.[key] || '', 90);
  return { hotel, stay: pick('stay'), play: pick('play'), eat: pick('eat'), avoid: pick('avoid'), deal: pkg ? pick('deal') : '',
    sources: sources.slice(0, 4).map(row => ({ title: clip(row.title, 40), url: row.url })) };
}
