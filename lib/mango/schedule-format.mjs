// The scheduling wire format owns both sides of a call. The pipeline
// sees ordinary itinerary cards regardless of how the model encoded them.
import { catalogCity } from './place-identity.mjs';
import { STAY_SCHEDULE_NOTE } from './staycation.mjs';

const LODGING_NOTE = '用户点名住 pack.lodging 这家酒店：第1天到了先排一张这家酒店的卡（type 用 place，名字就是酒店名，带上它的 poiId）办入住、放行李，之后每天从这里出发、晚上回这里；路线尽量围着它排，不用另找住处。';

export const SCHEDULE_INSTRUCTIONS = `你是团团的排程助手。代码已经把这趟要用的资料查好放在 pack 里，你只负责排每天的卡片，最后调用 submit_itinerary 交卡片；给用户看的那段话由下一步看着定稿来写，你不用写。
- 资料够用就直接交。pack 里缺了你非用不可的东西（比如想安排的地点没有 poiId，或要核对两地路程），可以先用查询工具补查一轮，补查只有一次机会，之后必须交卡片。
- dayCount、出发日期以 brief 为准；brief.startDate 为空说明日子还没定（roughTime 是用户说的大概时间），按季节排，不编具体日期和车次。dayNumber 从 1 开始；period 0 上午、1 下午、2 傍晚，time 写的时段要和 period 一致。
- 每张景点和吃饭卡的 time 写一句能照着玩的口语，比如“从东门进，沿江边栈道往北走到广济桥，傍晚看浮桥合拢”，不少于 8 个字；不要写成“交通：高铁”“亮点：古建筑”这种字段。散步、看日落这类体验写进 time，name 用真实地名。
- 主要景点一处一张 place；午餐用 food（可以参考 foods 里的当地菜名，插图由系统按城市匹配）；需要歇脚用 rest。中间的日子至少两个有内容的安排；同一个景点不要跨天重复。
- 只用 pack.places 里 poiId 非空的 poiId 绑定定位；cardId 只填 pack.places 里同名景点的 cardId。没有 poiId 的地点可以保留无定位卡片，或补查 search_places。国外行程的 pack.places 通常是空的：把想排的景点一次性用 search_places 补查，query 写中文叫法，localName 写当地文字的正式名称（日本写日文，如「湯畑」「谷中銀座」），这样地图才能定位。
- 风格和强度要体现在选点和每天的密度上：轻松就少排、留空；用户要人少体验好时优先小众替代点。feasibility.status 为 tight 时精简点位，放不下的宁可少排。按 feasibility 里的每日时长上限和 wakePreference 排早晚。
- 出发地与目的地不在同一城市时，intercity 必须给去程和回程两条；车次、时刻、耗时只用 pack.transport 里的，并带上它的 sourceIds；查不到就只写交通方式。去程优先上午出发、当天下午前到的班次，回程优先最后一天下午或傍晚出发的班次，让首尾两天都还能玩上半天；用户不爱早起时去程选上午十点后出发的。
- creationRequirements 是代码从用户原话里读出的硬性要求，必须满足。
- 用户这一轮明确说出的长期习惯放进 profileChanges，quote 逐字引用本轮原话；没有就给空数组。`;

// When the local catalogue covers an ordinary trip, there is no need to
// repeat the same searches inside the planning model. Complex or poorly
// covered requests retain the full tool set and reasoning budget.
function localSchedule(preview) {
  return `你是陪人出门玩的朋友团团。用 submit_itinerary 一次交出行程。${preview ? '先列出全部 items，接着按原序写 notes，最后写其他字段。' : ''}保持目的地和天数，按用户想去的地方、节奏、习惯、每天时长限制来排，别把路线排绕了。必填 intro，这段开头用一句话说这次的取舍，不复述具体地点和时间，不假装自己去过。真实有影响的偏好才提。
每张卡都直接给用户看。dayNumber 从 1 开始；period 0 上午、1 下午、2 傍晚。每个主要景点一张 place，地点名用准确的短名，别加方位、活动或合并地名；吃饭用 food，按当地菜或街区起名；歇脚用 rest，名字写具体活动，别重复景点名。在 ${preview ? 'notes' : 'time'} 里用一句完整口语说清怎么走、看什么或吃什么，至少 8 个字。用二三十个字说清每站怎么玩，系统会在每张卡上显示计划时间，别重复钟点，别写价格、票务、开放时间、日出日落时刻或未经核实的说法。实用提醒由系统补。用户点名的地点优先，优先参考 pack 中当城的资料，景点不要跨天重复；中间每天至少两个实质安排，吃饭单独列 food，一处游览加一次休息不能替代一顿饭。选错城市、漏天、无视 creationRequirements 都会退回。
节奏轻松时每半天选一个重点，完整游览日的中午留一张 food 卡吃饭，别靠堆卡片把一天填满。有明确活动时间可填 startMinute 和 durationMinutes，其余只排时段，不用填空值。不需要起床、出发或回家占位。资料里没有的营业、票价、时刻和车程不要写。只输出真实需要填写的字段。`;
}
const JOURNEY_NOTE = '往返交通由系统另加，你只写当地活动。多城时严格按 pack.dailyCities 逐日游玩，景点卡填实际 cityName，吃饭和休息默认沿用当天城市。首日按 pack.transport.arrival 到达后至少留一小时再游览，若时间未定就从下午开始。末日按 leave 前至少两小时结束游览，乘飞机则提前三小时，未定就只排上午。换城市的那天留半天给路途，抵达新城后的第一张卡才说从哪座城市过来，别在上一座城的景点提前写到下一城。不要编造班次时刻。';

export function freshTopic(words) {
  return words.match(/门票|开放时间|闭馆|预约|人流|施工|临时|演唱会|节庆|营业时间|活动时间|实时|最新/)?.[0];
}

function schedulingMode(kit, plan, pack) {
  const words = kit.activeUserText();
  const covered = pack.places.length >= Math.min(5, plan.brief.dayCount * 2) && pack.cities.every(city => pack.places.some(place => place.city === city));
  const special = /门票|预约|演唱会|开放时间|闭馆|营业|航班号|查票|夜车|换乘|赶车|赶飞机|无障碍|轮椅|高反|过敏|自驾|徒步穿越|精确到|详细预算|必须|不能错过/.test(words);
  const quick = Boolean(kit.resolved.fastModel && !kit.base && !special && words.length < 400 && plan.brief.dayCount <= 6 &&
    kit.context.feasibility?.status !== 'tight' && (covered || plan.stay && pack.hotels?.length));
  // A food guide is background for the cards. Opening notices, requests
  // for a specific restaurant and timed transfers still use the full evidence format.
  const stay = Boolean(plan.stay);
  const ordinary = stay ? !pack.transport && pack.hotels?.[0]?.name && plan.brief.dayCount <= 4
    : !pack.lodging && !freshTopic(words) && !/排队|订位|具体店名|哪家店|人均|价格|订餐/.test(words) &&
      (!pack.transport || plan.brief.dayCount >= 2 && !/夜航|红眼|中转|直飞|出发时间|最晚|最早|凌晨|船票|大巴|包车|骑行/.test(words));
  const compact = quick && ordinary && (pack.cities.length === 1 || !stay && pack.cities.length === 2 && plan.brief.dayCount >= 4) &&
    (stay || !kit.context.creationRequirements.budget) && !kit.context.creationRequirements.cityDays.length;
  const dailyCities = pack.cities.length === 2 && compact
    ? Array.from({ length: plan.brief.dayCount }, (_, day) => pack.cities[day < Math.ceil(plan.brief.dayCount / 2) ? 0 : 1]) : null;
  const preview = Boolean(compact && !stay && !dailyCities && kit.searchPlaces && kit.resolved.provider === 'bailian');
  return { quick, compact, dailyCities, preview, stay };
}

function compactPack(pack, { dailyCities, stay }) {
  const notes = rows => rows.map(({ title, excerpt }) => ({ title, excerpt }));
  if (stay) {
    const { name, nearby, review, star } = pack.hotels[0];
    return {
      cities: pack.cities, scenario: pack.scenario, hotels: [{ name, nearby, review, star }],
      hotelFacts: notes(pack.hotelFacts), places: pack.places.map(({ name, description }) => ({ name, description })),
    };
  }
  // Retain the complete options server-side. Scheduling only needs to know
  // when to start sightseeing and when to leave for the return trip.
  const { transport, places } = pack;
  const first = transport?.outbound[0], last = transport?.return[0];
  return {
    cities: pack.cities, dailyCities, foods: pack.foods,
    ...(pack.web.length ? { foodGuides: notes(pack.web) } : {}),
    places: places.map(place => ({ name: place.name, city: place.city,
      highlights: place.highlight || place.description, bestTime: place.bestTime, visitHours: place.visitHours })),
    transport: transport && { firstCity: transport.firstCity, lastCity: transport.lastCity,
      arrival: first?.arrival || null, leave: last?.departure || null, returnMode: last?.mode },
  };
}

function scheduleSchema(helpers, { quick, compact, dailyCities, preview, stay }) {
  const schema = structuredClone(helpers.submitSchema);
  delete schema.properties.items.items.properties.foodAssetId;
  if (!quick) return schema;
  schema.properties.items.items.properties.claims = helpers.compactClaims;
  if (compact) {
    const item = schema.properties.items.items;
    // The server adds verified material and evidence from the selected stops.
    for (const key of ['id', 'poiId', 'cardId', 'timing', 'claims']) delete item.properties[key];
    item.properties.startMinute = { type: 'integer', minimum: 0, maximum: 1439 };
    item.properties.durationMinutes = { type: 'integer', minimum: 1, maximum: 1440 };
    if (!dailyCities) delete item.properties.cityName;
    item.properties.type = { type: 'string', enum: ['place', 'food', 'rest'] };
    item.properties.time = { type: 'string', minLength: 8, maxLength: 100 };
    delete schema.properties.intercity;
    delete schema.properties.city;
    schema.required = schema.required.filter(name => !['intercity', 'city'].includes(name));
    item.properties.name = { type: 'string', maxLength: 80 };
    if (stay) return schema;
    schema.properties.intro = { type: 'string', maxLength: 90, description: '用一两句聊天的口吻说明为什么这样排，结合用户习惯和节奏。别写日期、价格、天气或预订。' };
    schema.required.push('intro');
    if (preview) {
      const notes = { type: 'array', items: item.properties.time, description: '和 items 逐项对应，数量、顺序完全相同。每一项用二三十个字说句完整的口语。' };
      delete item.properties.time;
      item.required = item.required.filter(key => key !== 'time');
      schema.properties = { items: schema.properties.items, notes, ...schema.properties };
      schema.required.push('notes');
    }
  }
  return schema;
}

// Only the completed array is used for read-only map queries. The same
// lookup promises are awaited again when validating the final cards.
function previewStops(locate, city) {
  let started = false;
  return (name, raw) => {
    if (started || name !== 'submit_itinerary' || !raw.includes(']')) return;
    let items;
    try { ({ items } = JSON.parse(raw.slice(0, raw.lastIndexOf(']') + 1) + '}')); }
    catch { return; } // A later chunk may complete the list.
    if (!Array.isArray(items)) return;
    started = true;
    const stops = items.filter(item => item?.type === 'place' && typeof item.name === 'string' && item.name.length <= 80);
    void Promise.allSettled(stops.slice(0, 24).map(item => locate(item.name, city)));
  };
}

function joinScheduleNotes(args, failure) {
  if (!Array.isArray(args.items) || !Array.isArray(args.notes) || args.items.length !== args.notes.length ||
      args.notes.some(note => typeof note !== 'string' || note.trim().length < 8 || note.length > 100)) {
    throw failure('每张卡都要有一句游玩建议。请按 items 原顺序填写同样数量的 notes，每句 8 至 100 字。', 502, 'INVALID_TOOL_ARGUMENTS');
  }
  args.items.forEach((item, i) => { item.time = args.notes[i]; });
  delete args.notes;
}

function normalizeCards(args, mode, failure, pack) {
  if (!args) throw failure('submit_itinerary 的参数不是有效 JSON。', 502, 'INVALID_TOOL_ARGUMENTS');
  if (mode.preview) joinScheduleNotes(args, failure);
  const items = Array.isArray(args.items) ? args.items : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') throw failure('卡片内容不完整，请按原顺序补齐。', 502, 'INVALID_TOOL_ARGUMENTS');
    const expected = mode.dailyCities?.[item.dayNumber - 1];
    if (expected && !item.cityName && ['food', 'rest'].includes(item.type)) item.cityName = expected;
    if (expected && catalogCity(item.cityName) !== catalogCity(expected)) {
      throw failure('第' + item.dayNumber + '天只在' + expected + '活动，调整这一天的地点与文字。', 502, 'INVALID_TOOL_ARGUMENTS');
    }
    // Bind an illustration only for one unambiguous match in this city.
    // An unrelated image id must not invalidate a well-formed trip.
    delete item.foodAssetId;
    if (item.type === 'food' && typeof item.name === 'string') {
      const city = catalogCity(item.cityName || args.cityName);
      const dishes = pack.foods.filter(food => catalogCity(food.city) === city && food.name && item.name.includes(food.name));
      if (dishes.length === 1) item.foodAssetId = dishes[0].foodAssetId;
    }
    if (item.type === 'food' && /^(?:通用用餐|通用餐饮|用餐占位)$/.test(item.name)) {
      item.name = /午[饭餐]|中午/.test(item.time) ? '附近吃午饭' :
        /晚[饭餐]/.test(item.time) ? '附近吃晚饭' : /早[饭餐]/.test(item.time) ? '吃早餐' : '附近找家小店吃饭';
    }
  }
  if (!mode.compact || mode.stay) delete args.intro;
  if (!mode.compact) return;
  if (mode.stay) {
    const hotel = pack.hotels[0];
    const checkIn = items.find(item => item.dayNumber === 1 && item.type === 'place' &&
      (item.name === hotel.name || item.name === '入住' + hotel.name));
    if (!checkIn) throw failure('第一天用酒店全名「' + hotel.name + '」安排一张入住卡。', 502, 'INVALID_TOOL_ARGUMENTS');
    checkIn.name = hotel.name;
    if (hotel.poiId) checkIn.poiId = hotel.poiId;
    for (const item of items) {
      if (item === checkIn || item?.type !== 'place') continue;
      const nearby = pack.places.find(place => place.name === item.name);
      if (nearby?.cardId) item.cardId = nearby.cardId;
      if (nearby?.poiId) item.poiId = nearby.poiId;
    }
  }
  args.city = args.cityName;
  args.intercity = [];
  for (const item of items) {
    if (item.startMinute != null || item.durationMinutes != null) {
      item.timing = {};
      if (item.startMinute != null) item.timing.startMinute = item.startMinute;
      if (item.durationMinutes != null) item.timing.durationMinutes = item.durationMinutes;
      delete item.startMinute;
      delete item.durationMinutes;
    }
  }
}

export function createScheduleFormat(kit, plan, pack, locate) {
  const { helpers } = kit;
  const mode = schedulingMode(kit, plan, pack);
  const dayNotes = mode.compact && !mode.stay && plan.brief.dayCount >= 3
    ? '中间每天至少两项有内容的安排。只有一个全天景点时，留足游览时间，把在附近吃早餐或离开后吃当地菜单列一张 food，不把两处景点拼到一张卡里。有日期看 weekdays，博物馆尽量避开惯常闭馆日，具体开放仍待确认。用户指定的留白优先。开头只写卡片里确实做到的事。'
    : '';
  let instructions;
  if (!mode.compact) {
    instructions = SCHEDULE_INSTRUCTIONS + (plan.stay ? '\n\n' + STAY_SCHEDULE_NOTE : pack.lodging ? '\n\n' + LODGING_NOTE : '') +
      (mode.quick ? '\n资料已备好，直接提交。缺少定位可保留地点但不要编造编号。仅填写有依据的字段，明确点名的地点不能漏。' : '');
  } else if (mode.stay) {
    instructions = '你是团团。按 brief 和用户的要求调用 submit_itinerary 提交每天的卡片。dayNumber 从1开始，period 为上午0、下午1、傍晚2，time 用二三十字的完整口语说怎么玩，不写时间数字、价格或预订。只填需要的字段，地点编号由程序匹配。没有新增长期偏好时 profileChanges 填空数组。\n' + STAY_SCHEDULE_NOTE;
  } else {
    const allocation = mode.dailyCities ? mode.dailyCities.map((city, day) => '第' + (day + 1) + '天在' + city).join('、') : '';
    instructions = localSchedule(mode.preview) + dayNotes + (pack.transport || allocation ? '\n' + JOURNEY_NOTE : '') +
      (allocation ? '\n' + allocation + '，包括吃饭和休息卡。转移只写在新城市当天。确保景点跨天不重复。' : '') +
      (pack.web.length ? '\n参考 foodGuides 安排当地菜和小吃，尊重用户对口味和人流的要求，不杜撰店名、营业时间、人流或排队情况。' : '') +
      '\n' + helpers.toneInstructions[kit.context.tone] + helpers.lengthInstructions[kit.context.replyLength] + (kit.context.emoji ? '' : '不要使用表情。');
  }
  return {
    quick: mode.quick,
    instructions,
    parameters: scheduleSchema(helpers, mode),
    input: source => {
      const view = { ...source, foods: source.foods.map(({ name, city }) => ({ name, city })) };
      return mode.compact ? compactPack(view, mode) : view;
    },
    onArguments: mode.preview ? previewStops(locate, pack.cities[0]) : undefined,
    normalize: args => normalizeCards(args, mode, helpers.failure, pack),
  };
}
