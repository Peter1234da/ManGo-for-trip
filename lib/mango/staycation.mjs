import { namesHotel } from './hotel-offer.mjs';
// 微度假：酒店本身就是目的地。团团排这类行程时，先从飞猪挑预算内的好酒店，
// 再围绕酒店里的体验（泳池、SPA、下午茶、景观房、酒店餐厅）排一两天，周边只做可选。
import { createHash } from 'node:crypto';
import { createModelSession, rethrowMeterError } from './model-provider.mjs';
import { CITY_COORDS } from './trip-feasibility.mjs';

const STAY_WORDS = /微度假|staycation|好酒店|围绕酒店|酒店(?:里|内)?(?:躺|度假|放松|宅)|度假(?:酒店|村)|住一晚|酒店套餐/i;

/** 用户这趟是不是“住一晚好酒店”式的微度假。 */
export function isStaycation(text) {
  return STAY_WORDS.test(String(text || ''));
}

const GENERIC_HOTEL = /^(?:一|两|好|温泉|度假|五星|四星|五星级|豪华|精品|网红|亲子|海景|湖景|江景|景观|主题|连锁|快捷|经济|商务|特色|设计|高档|星级|便宜|附近|市中心|这|那|大)*$/;

/** 从原话里读出点名的酒店（「」或“”里的名字）和每晚预算。 */
export function readStayRequest(text) {
  const words = String(text || '');
  const quoted = [...words.matchAll(/[「“"]([^」”"\n]{2,40}(?:酒店|宾馆|度假村|山居|庄园|民宿|客栈|别墅|饭店|行馆|旅馆|安缦|悦榕庄|[A-Za-z]{3,}))[」”"]/g)].at(-1)?.[1] || '';
  // 没加书名号的「住在杭州新新饭店」也认；「住一晚好酒店」「住个温泉酒店」这类泛称不算点名。
  const bare = [...words.matchAll(/(?:入住|住|订了?)(?:在|进)?([\p{Script=Han}A-Za-z·]{2,14}?(?:酒店|饭店|宾馆|度假村|客栈))/gu)]
    .map(match => match[1]).filter(name => !/[的个晚点家]/.test(name) && !GENERIC_HOTEL.test(name.replace(/(?:酒店|饭店|宾馆|度假村|客栈)$/, ''))).at(-1) || '';
  const named = quoted || bare;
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
  // 点名了酒店，挑哪一档已经定了，不用再问预算。
  if (readStayRequest(words).hotel) return true;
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

export const STAY_INTAKE_NOTE = '这趟是酒店微度假：酒店本身就是目的地，出发地默认就是这座城市，风格和节奏代码已按酒店度假、轻松处理，不要再问。没说住几晚就按一晚两天；只问还缺的目的地或入住日期；suggestions 用“这周六入住，住一晚”这样的说法。';

export const STAY_SCHEDULE_NOTE = `这趟是酒店微度假，按实际入住晚数排，酒店本身就是目的地，下面几条优先于上面的通用规则：
- 从 pack.hotels 里选第一家作为这趟的核心酒店（用户点名的已经排在第一）。第1天下午放一张 place 卡入住：name 只写酒店全名，定位由程序匹配，time 写怎么入住、先去看哪儿。
- 每天的主体是酒店里的体验。pack.hotelFacts 为空时，只写入住、吃饭和休息，用户想用的设施先让用户按房型跟酒店确认，别默认有泳池、浴缸或特定景观。只写 pack.hotelFacts 或酒店评价里有依据的设施，用户想泡澡、看景不代表有对应的浴缸或景观房，要提醒先确认房型；没查到的设施不编，改成“回房间歇会儿”“睡到自然醒慢慢吃早餐”这类不依赖设施的安排。酒店里的体验用 rest 卡（name 写成“泳池放空”“露台看日落”这样的短名），在酒店里吃的每一顿（晚饭、第二天的早餐、下午茶）都用 food 卡（name 写餐厅或“酒店里慢慢吃早餐”），都不填 poiId。
- 周边只做可选：整趟最多一两处离酒店近的地方（pack.places 里挑），放在第一天入住前或最后一天退房后，time 里写明“想出门再去”。
- 最后一天上午留给一张早餐 food 卡和退房（退房写成 rest 卡；leave、arrive 只用于 pack.transport 里的城际车次，本地度假不要用），中午前后结束；不要把每天塞满，中间留空本身就是这趟的意义。
- 输入里有 perks.benefits（用户的会员等级在这家酒店官网写明的权益）时：有行政酒廊就在傍晚排一段酒廊欢乐时光；有延迟退房就把最后一天退房排到对应时间，卡片里写“会员可以申请延迟退房”；sure 为 false 的写成“可以申请、视房态”。没有 perks 就不提会员。`;

export const STAY_NARRATE_NOTE = '这趟是酒店微度假，住几晚按定稿来。开头一两句说这趟围绕哪家酒店、为什么选它（结合位置、评价和预算），系统会单独写明房价和预订状态，不在正文里重复报价或比较套餐。定稿里有备选酒店时，末尾顺口提一两家。逐天写的时候重点讲在酒店里怎么过，周边地点说明是可选的。定稿里有“会员权益”时，开头之后用一两句讲这趟用得上的（酒廊、延迟退房、升房这类），说明是集团官网写的，只讲定稿里列出的条目，没列的（比如酒廊）不要自己补，不确定的说“可以申请、视房态”，积分规则挑一条最实用的顺口提。没有会员权益就不提会员。定稿里有“行前备忘”时，在逐天之后挑 2–3 条用自己的话说，口气是“可以问一句”，不说成一定有；有“可以直接发给酒店的话”就原样放在回复最后，单独一段，前面一句说明可以复制发给酒店；定稿里没有这一项，就不要自己写发给酒店的话。';

/** 定稿里给讲述看的酒店那几行。 */
export function hotelLines(hotels) {
  if (!hotels?.length) return [];
  const [main, ...rest] = hotels;
  const line = hotel => `${hotel.name}${hotel.star ? `（${hotel.star}）` : ''}${hotel.price ? `，飞猪查询时 ${hotel.price}/晚` : ''}${hotel.nearby ? `，${hotel.nearby}` : ''}${hotel.review ? `，住客说“${hotel.review}”` : ''}`;
  return [`这趟住：${line(main)}；价格只代表查询时，还没预订`, ...(rest.length ? [`备选酒店：${rest.slice(0, 2).map(line).join('；')}`] : [])];
}

/** 首页「这次想怎么过」：用户点的心情 → 飞猪酒店搜索的关键词。 */
// 只有这几种心情往度假村方向挑；其余默认挑市中心的高端五星。
export const STAY_MOODS = Object.freeze({ 泡汤放空: '温泉', 看山看水: '度假', 带娃玩水: '亲子' });

/** 只接受点名本店的套餐。相同区域或同一品牌的其他分店不能共用报价。 */
export function packageFor(hotel, packages, others = []) {
  return packages.find(item => namesHotel(hotel.name, item.title) &&
    !others.some(other => other.name !== hotel.name && namesHotel(other.name, item.title))) || null;
}

async function askModel(model, system, input, tool) {
  const session = createModelSession(model.resolved, model.key);
  const payload = await session.complete([{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }],
    [{ type: 'function', function: tool }], model.signal, 'auto', { thinking: false, toolName: tool.name, meter: model.meter, stage: tool.name });
  const call = (payload.message?.tool_calls || []).find(item => item.function?.name === tool.name);
  return call ? JSON.parse(call.function.arguments || '{}') : null;
}

const TOP_BRANDS = /四季|文华东方|丽思卡尔顿|宝格丽|瑰丽|半岛|柏悦|安缦|华尔道夫|瑞吉|迪生|艾迪逊|嘉佩乐|六善|虹夕诺雅|璞丽|JW\s*万豪|Four Seasons|Mandarin|Ritz|Bvlgari|Rosewood|Peninsula|Park Hyatt|Aman|Waldorf|St\.? Regis|Edition|Capella|Six Senses|Hoshinoya/i;
const INTL_BRANDS = /万豪|W酒店|^W\b|洲际|皇冠假日|英迪格|金普顿|香格里拉|嘉里|希尔顿|康莱德|凯悦|君悦|安达仕|威斯汀|索菲特|莱佛士|费尔蒙|悦榕庄|艾美|喜来登|凯宾斯基|朗廷|朗豪|尼依格罗|康得思|美高梅|Marriott|InterContinental|Crowne Plaza|Indigo|Kimpton|Shangri|Kerry|Hilton|Conrad|Hyatt|Andaz|Westin|Sofitel|Raffles|Fairmont|Banyan|Le M[eé]ridien|Sheraton|Kempinski|Langham|Niccolo|Cordis|MGM/i;
// 民宿、公寓、独栋别墅这类不是 Staycation 要的「好酒店」，排到后面；名字里带「酒店」的别墅度假酒店不算。
const NOT_HOTEL = /民宿|客栈|青旅|青年旅舍|公寓|雅诗阁|馨乐庭|奥克伍德|Ascott|Oakwood/i;
const RENTAL = /别墅|合院|独栋/;
const km = (a, b) => { const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r; const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };

/** 品牌档次：顶奢 2、高端国际 1、其它 0。飞猪的品牌名常是集团名（柏悦给的是「凯悦」），所以品牌名和酒店名一起看。 */
export function brandTier(hotel) {
  const words = `${hotel.brand || ''} ${hotel.name || ''}`;
  return TOP_BRANDS.test(words) ? 2 : INTL_BRANDS.test(words) ? 1 : 0;
}

/**
 * 市中心高端五星优先：顶奢 > 高端国际 > 其它；民宿、公寓、独栋别墅排到最后；离市中心 8 公里内加分、25 公里外减分（心情选了泡汤、看山看水就不管远近）。
 * 同分按飞猪原来的顺序。
 */
export function notHotel(hotel) {
  const name = String(hotel.name || '');
  return NOT_HOTEL.test(name) || (RENTAL.test(name) && !/酒店|饭店|宾馆/.test(name));
}

export function rankStayCandidates(places, city = '', mood = '') {
  const center = CITY_COORDS[String(city).replace(/市$/, '')];
  const resort = mood === '泡汤放空' || mood === '看山看水';
  const score = place => {
    let value = brandTier(place) * 2 - (notHotel(place) ? 3 : 0);
    if (center && !resort && Number.isFinite(place.lng) && Number.isFinite(place.lat)) {
      const distance = km(center, [place.lng, place.lat]);
      value += distance <= 8 ? 1.5 : distance >= 25 ? -2 : 0;
    }
    return value;
  };
  return places.map((place, index) => ({ place, index, value: score(place) })).sort((a, b) => b.value - a.value || a.index - b.index).map(row => row.place);
}

export const STAY_SLOTS = Object.freeze(['景观出片', '睡眠回血性价比', '馆内玩乐']);
const PICK_TOOL = { name: 'pick_hotels', description: '按三个定位各挑一家，并写理由和短处。', parameters: { type: 'object', additionalProperties: false, required: ['picks'], properties: {
  picks: { type: 'array', maxItems: 3, items: { type: 'object', additionalProperties: false, required: ['id', 'slot', 'reason', 'downside'], properties: {
    id: { type: 'string', description: '候选的 id，原样抄。' },
    slot: { type: 'string', enum: STAY_SLOTS, description: '这家占哪个定位；三家的定位不能重复。' },
    reason: { type: 'string', description: '一句话，30 字以内：为什么这家最合这个定位。只用候选里给的信息，不重复价格和星级。' },
    downside: { type: 'string', description: '一个真实短处，20 字以内（比如离市区远、房型偏小）；装修年份和周末价格另有提醒，这里不要再说；候选信息里看不出就留空。' },
  } } },
} } };

// 装修年份和周末差价由卡片下面的提醒讲（只用飞猪的真实数字），短处里再说一遍就重复了。
const REPEATS_WARNING = /装修|翻新|(?:设施|房间|公区).{0,4}(?:旧|老)|偏旧|显旧|老旧|周[六末].{0,6}(?:贵|涨|加价)/;
export const stayDownside = text => REPEATS_WARNING.test(text || '') ? '' : clip(text, 40);

/** 团团按三个定位各挑一家，每家一句理由、一个真实短处；某个定位没有合适的就少给一家。模型不可用时按排序取前三家、不写定位。 */
export async function pickStayHotels({ places, mood = '', budget = null, model }) {
  const pool = places.slice(0, 8);
  let picks = [];
  try {
    const out = model ? await askModel(model, '你是团团，帮用户挑这次 Staycation 住的酒店。按「景观出片」「睡眠回血性价比」「馆内玩乐」三个定位各挑一家最合适的，三家定位不能重复；某个定位在候选里没有合适的就不挑，不要硬凑。候选已按市中心高端五星优先排好，同等合适时选排在前面的。理由和短处像朋友说话，不编候选里没有的设施和数字。',
      { mood: mood || '没说', budgetPerNight: budget, candidates: pool.map(p => ({ id: p.id, name: p.name, brand: p.brand || '', star: p.category, near: p.district, address: p.address, price: p.priceLabel, renovated: p.renovated || '' })) }, PICK_TOOL) : null;
    const seen = new Set();
    picks = (out?.picks || []).filter(pick => pool.some(p => p.id === pick.id) && STAY_SLOTS.includes(pick.slot) && !seen.has(pick.slot) && seen.add(pick.slot)).slice(0, 3);
  } catch (error) { rethrowMeterError(error); picks = []; }
  if (!picks.length) picks = pool.slice(0, 3).map(p => ({ id: p.id, slot: '', reason: '', downside: '' }));
  const order = slot => STAY_SLOTS.includes(slot) ? STAY_SLOTS.indexOf(slot) : 9;
  return picks.sort((a, b) => order(a.slot) - order(b.slot)).map(pick => ({ ...pool.find(p => p.id === pick.id), slot: pick.slot || '', reason: clip(pick.reason, 60), downside: stayDownside(pick.downside) }));
}

/** 用户在卡片上点了「就住这家」带回来的那家酒店：只留排程要用的字段。 */
export function parseStayChoice(value) {
  if (!value || typeof value !== 'object' || typeof value.name !== 'string' || !value.name.trim()) return null;
  const text = (field, max) => typeof value[field] === 'string' ? value[field].slice(0, max) : '';
  const number = field => value[field] != null && value[field] !== '' && Number.isFinite(Number(value[field])) ? Number(value[field]) : null;
  const pkg = value.package && typeof value.package === 'object' && typeof value.package.title === 'string' && namesHotel(value.name, value.package.title)
    ? { title: value.package.title.slice(0, 80), price: Number.isFinite(Number(value.package.price)) && Number(value.package.price) > 0 ? Number(value.package.price) : null, link: typeof value.package.link === 'string' ? value.package.link.slice(0, 400) : '' } : null;
  return { id: text('id', 60), name: text('name', 80), category: text('category', 20), district: text('district', 40), address: text('address', 120), brand: text('brand', 30), renovated: text('renovated', 4),
    cost: number('cost'), priceLabel: text('priceLabel', 20), rating: number('rating'), lng: number('lng'), lat: number('lat'), link: text('link', 400),
    photos: Array.isArray(value.photos) ? value.photos.filter(src => typeof src === 'string').slice(0, 3) : [], city: text('city', 40), package: pkg, source: 'flyai' };
}

const PROFILE_TOOL = { name: 'hotel_profile', description: '交出这家酒店的住、玩、吃、避坑。', parameters: { type: 'object', additionalProperties: false, required: ['stay', 'play', 'eat', 'avoid'], properties: {
  stay: { type: 'string', description: '选什么房、什么朝向楼层，40 字内；资料没有就留空。' },
  play: { type: 'string', description: '泳池、SPA、温泉、活动等能玩的和开放时段，50 字内。' },
  eat: { type: 'string', description: '早餐、下午茶、值得吃的餐厅，40 字内。' },
  avoid: { type: 'string', description: '一两条住客真实槽点或限制（离市区远、季节关闭、要预约），40 字内。' },
  deal: { type: 'string', description: '只说明套餐标题里明确的内容、人数和晚数，不推断比单订更便宜。没有套餐留空。' },
  services: { type: 'string', description: '酒店能提供的服务（接送、行李寄存、儿童俱乐部、管家、洗衣等），资料里写了的，50 字内；没写留空。' },
  accepts: { type: 'string', description: '酒店能接受的情况（带宠物、带婴儿、晚到、提前入住、加床等），资料里明确写了的，50 字内；没写留空。' },
} } };

// 模型偶尔不留空，写成「未提及」「资料未写明」这类话；这样的分句当作没写。
const UNSTATED = /^(?:资料|网页|原文|信息)?(?:中|里)?(?:均|并|暂)?(?:未|没有?|无)(?:提及|写明|说明|提到|写|记载|相关(?:信息|内容)?)|^(?:无|暂无|不详|未知|无相关信息)$|^[^：:]{1,12}[：:]\s*(?:未提及|未写明|未说明|暂无|无|不详|未知)$|^.{1,12}(?:未提及|未写明|未说明)$/;
export function dropUnstated(text) {
  return String(text || '').split(/(?<=[；;。])/).map(part => part.trim()).filter(part => part && !UNSTATED.test(part.replace(/[；;。，,\s]+$/, ''))).join('').replace(/[；;]$/, '');
}

// The hotel details page and schedule share the same public search result.
export const hotelFacilitiesQuery = hotel => hotel + ' 客房浴缸 餐饮 泳池 SPA 设施与服务';

export function matchingHotelSources(hotel, rows) {
  return rows.filter(row => row?.url && (namesHotel(hotel, row.title) ||
    namesHotel(hotel, row.excerpt || row.snippet || row.summary || row.content)));
}

// A request for a bathtub or a listing for a different branch cannot
// establish the facilities in this hotel. Keep the time slot useful even
// when the hotel search failed, and ask before assuming an entitlement.
const amenities = [
  [/泳池|游泳池|游泳馆/, '泳池'],
  [/泡澡|浴缸|浴池/, '浴缸'],
  [/温泉|私汤/, '温泉'],
  [/水疗|SPA/i, '水疗'],
  [/行政酒廊|行政楼层|会员酒廊/, '行政酒廊'],
  [/健身房|健身中心/, '健身房'],
  [/露台|阳台/, '露台'],
  [/景观房|江景房|湖景房|海景房|落地窗/, '窗外景色'],
  [/客房送餐|送餐到房/, '客房送餐'],
];
const membership = /会员|凭.{0,4}(?:金卡|白金)|尊贵白金|白金卡/;

export function stayCardText(item, hotel, facts, benefits = []) {
  if (!['place', 'rest', 'food'].includes(item.type)) return item;
  const checkIn = item.type === 'place' && hotel?.name && item.name.includes(hotel.name);
  if (item.type === 'place' && !checkIn) return item;
  const words = (checkIn ? '' : item.name) + ' ' + item.time;
  const entitled = benefits.flatMap(benefit => benefit.perks.map(perk => perk.text));
  const sources = [...facts.map(row => row.excerpt), hotel?.review, ...entitled].filter(Boolean)
    .flatMap(text => text.split(/[。；！？\n]/)).filter(part => !/暂无|没有|不含|不提供|暂停|关闭|维修|未开放|未设|无泳池/.test(part));
  const missing = amenities.filter(([pattern]) => pattern.test(words) && !sources.some(text => pattern.test(text)));
  const noPerk = (!benefits.length && membership.test(words)) || (/延迟退房|延后退房/.test(words) && !entitled.some(line => /退房/.test(line)));
  if (!missing.length && !noPerk) return item;
  if (checkIn) return { ...item, time: '先把行李放好，跟前台确认一下房型和今天能用的设施，再决定怎么玩。' };
  if (/退房/.test(item.name)) return { ...item, name: '收拾行李退房', time: '按前台确认的时间退房，想晚点走就提前问问能不能延后。' };
  if (item.type === 'food') return { ...item, name: ['早餐', '午饭', '晚饭'][item.period],
    time: '先问问酒店有什么吃的，没碰上喜欢的就在附近找家小馆子。' };
  const ask = missing.map(([, name]) => name).join('和');
  if (ask && /浴缸|窗外景色/.test(ask)) return { ...item, name: '回房间歇会儿',
    time: ask.includes('浴缸') ? '先问清楚这个房型有没有浴缸，没浴缸的话就冲个热水澡，窝着歇会儿。'
      : '先看看这个房型窗外的景色合不合心意，这会儿就在房间里歇一歇。' };
  return { ...item, name: '留点自由时间', time: ask
    ? '想用' + ask + '的话，先问问前台有没有、当天能不能用，不方便就在房间歇歇。'
    : '这段时间就留给自己，看看书听听歌，想歇多久都行。' };
}

export function stayCardIntro(hotel, nights, words) {
  const wish = [/泡澡|浴缸/.test(words) && '有没有浴缸', /夜景|景观房|江景|湖景|海景/.test(words) && '窗外能看到什么'].filter(Boolean);
  const remind = wish.length ? '订之前记得问清楚选的房型' + wish.join('、') + '。' : '想出去走走就挑附近一处，不用特意赶景点。';
  return '按你选的' + hotel.name + '住' + (['', '一', '两', '三'][nights] || nights) + '晚来排，吃饭和休息之间都留点空，想多坐一会儿也不用赶。' + remind;
}

/** 酒店详情：搜两组网页原文，模型拆成住、玩、吃、避坑；只用资料里写了的。 */
export async function stayHotelProfile({ hotel, city, pkg = null, model, search }) {
  if (pkg && !namesHotel(hotel, pkg.title)) pkg = null;
  const queries = [hotelFacilitiesQuery(hotel), `${hotel} 入住体验 住客评价 缺点`];
  const found = await Promise.all(queries.map(query => search(query).catch(error => { rethrowMeterError(error); return { results: [] }; })));
  const sources = matchingHotelSources(hotel, found.flatMap(result => result?.results || [])).slice(0, 8);
  const notes = sources.map(row => ({ title: clip(row.title, 40), text: clip(row.content || row.excerpt || row.snippet || row.summary || '', 900) })).filter(row => row.text);
  let profile = null;
  try {
    profile = notes.length && model ? await askModel(model, '把下面关于这家酒店的网页资料，按住、玩、吃、避坑、能提供的服务、能接受的情况整理成短句。只写资料里明确写了的，没写的那一项留空；不写价格。',
      { hotel, city, package: pkg ? { title: pkg.title, price: pkg.price } : null, notes }, PROFILE_TOOL) : null;
  } catch (error) { rethrowMeterError(error); profile = null; }
  const pick = key => clip(dropUnstated(profile?.[key]), 90);
  return { hotel, stay: pick('stay'), play: pick('play'), eat: pick('eat'), avoid: pick('avoid'), deal: pkg ? pick('deal') : '', services: pick('services'), accepts: pick('accepts'),
    sources: sources.slice(0, 4).map(row => ({ title: clip(row.title, 40), url: row.url })) };
}
