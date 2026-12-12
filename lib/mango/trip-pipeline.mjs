// 团团排新行程的流水线。代码备料，模型排；代码核对，模型讲：
// ① 接待（代码读出五项和目的地，读不全时请一次模型）→ ② 补齐五项（模型只问缺的）
// → ③ 备料（代码并行查齐天气、车次、景点、美食）→ ④ 排程（模型只交卡片，最多补查一次）
// → ⑤ 定稿（代码编译、按天复核时长、补景点资料）→ ⑥ 讲述（模型看着定稿写话，不带工具）。
// 每道工序往下只传结论，不传过程；讲述失败时核对过的卡片照样交给用户。
import { createModelSession, rethrowMeterError } from './model-provider.mjs';
import { dayLines } from './agent-local.mjs';
import { PERSONA } from './persona.mjs';
import { finishActivity } from './agent-activity.mjs';
import { cardLibrary, materialLibrary } from './agent-catalog.mjs';
import { catalogCity, mismatchedArrival } from './place-identity.mjs';
import { assessPreTripFeasibility, reviewDraftFeasibility, sameScheduledPlace, destinationText, extractHintsFromConversation, spokenOrigin, normalizeCityName, CITY_COORDS, haversineKm } from './trip-feasibility.mjs';
import { fullLocalDays, suggestMealInGap } from './meal-planning.mjs';
import { creationRequirements, compileItineraryCreation, creationReplyText, creationChangeNotes, insertCreationChangeNotes, buildDraftSuggestions, placeProfileHighlight } from './itinerary-creation.mjs';
import { replyConflicts, asksKnownOrigin, promisesMissingLunch } from './reply-check.mjs';
import { attachItineraryProfiles } from './itinerary-profile-references.mjs';
import { attachIntercityLegs, daytimeOptions, plannedLegs } from './intercity.mjs';
import { applyProposalChange } from './proposal-contract.mjs';
import { normalizeEvidence } from './evidence.mjs';
import { addDays } from './calendar-date.mjs';
import { temperatureRange } from './temperature.mjs';
import { extractSpokenBrief, parseSpokenDays, PROVINCES, saidInConversation, BRIEF_FIELDS, normalizeBriefValue, roughTripDate } from './planning-brief.mjs';
import { tripModeFromSignals, tripModeFromHint } from './trip-mode.mjs';
import { readMemberships, mergeMemberships, savedMemberships, stayBenefits } from './loyalty.mjs';
import { stayTips, stayTipLines } from './stay-tips.mjs';
import { buildStayPicks } from './stay-picks.mjs';
import { hotelFacilitiesQuery, matchingHotelSources, stayCardText, stayCardIntro, readStayRequest, stayBudgetKnown, STAY_BUDGET_ASK, STAY_BUDGET_CHOICES, compactHotel, rankHotels, rankStayCandidates, hotelLines, STAY_INTAKE_NOTE, STAY_NARRATE_NOTE } from './staycation.mjs';
import { createScheduleFormat, freshTopic, SCHEDULE_INSTRUCTIONS } from './schedule-format.mjs';

const FIELD_KEYS = { origin: 'trip.origin', startDate: 'trip.start_date', dayCount: 'trip.day_count', style: 'trip.style', intensity: 'trip.intensity' };
const FIELD_LABELS = Object.fromEntries(Object.entries(FIELD_KEYS).map(([field, key]) => [field, BRIEF_FIELDS[key].label]));
// Travel regions that are not one city. Anything else resolves through the card
// library (a province lists its cities) or stays a single city.
const REGION_CITIES = { 潮汕: ['潮州', '汕头'], 西双版纳: ['景洪'], 川西: ['康定', '稻城'], 江南: ['苏州', '杭州'] };
const LIBRARY_PLACES = [...new Set(cardLibrary.map(card => card.cityName).filter(Boolean))];
const PLAN_CALL_MS = { intake: 45000, schedule: 170000, narrate: 75000 };
const PACK_TTL_MS = 20 * 60000;
// A retried message reuses what was already fetched for the same trip, so a
// failure late in the pipeline does not redo the lookups.
const packCache = new Map();
// 分步存档：排程交出的卡片按“同一条消息、同一份资料包、同一段原话”存下，直到这一趟讲完。
// 定稿或讲述那一步失败、用户点重试时，从定稿接着跑，不再重排一遍。
const draftCache = new Map();
const keep = (cache, key, value) => { cache.set(key, { at: Date.now(), ...value }); if (cache.size > 50) cache.delete(cache.keys().next().value); };
const fresh = entry => entry && Date.now() - entry.at < PACK_TTL_MS ? entry : null;

const str = (value, max = 400) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const clip = (value, max) => { const s = str(value, max + 1); return s.length > max ? s.slice(0, max - 1) + '…' : s; };
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const dateLabel = iso => { const d = new Date(iso + 'T00:00:00Z'); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEKDAYS[d.getUTCDay()]}）`; };
const clock = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const PERIODS = ['上午', '下午', '傍晚'];

const INTAKE_INSTRUCTIONS = `你在帮团团读懂用户这一趟出行的需求，然后决定要不要追问。只调用 read_trip_request 一次。
1）从用户说过的话里摘出：目的地、出发地、出发日期、天数、旅行风格、旅行强度。每项都附上用户原话里逐字摘出的片段 quote；用户没说过的项 value 和 quote 都留空，绝不替用户猜，也不从天气、景点资料或你自己的推荐里推。相对日期按当前日期换算成 YYYY-MM-DD，只在能唯一确定那一天时才换算（如“这周六”“下周一”）；“12月中旬”“下个月”“周末”“月底”这类大概的时间不换算，出发日期留空；出发日期和天数都不用在 reply 里问，代码会在回复下面放一张日历让用户点；天数写 1–21 的整数；强度只能写轻松、适中、紧凑（“慢慢逛”“别太赶”算轻松）；风格用用户自己的说法简短概括，比如“吃为主、人少体验好”“历史古迹、打卡经典”“出片”；用户说过想去哪、想看什么、想吃什么、想怎么玩（如“想上雪山”“主要想吃”“对历史感兴趣”“要能出片”），就算说了风格，用这句原话作 quote。
2）reply 是给用户看的一条消息。context.missing 是代码确认还缺的项，再加上你也没读出来的项，就是这次要问的全部：用朋友口吻在一条消息里一次问齐，已知的项（尤其出发地）绝不再问；风格已经有了就不要再追问打卡还是人少。缺出发地时 askLocation=true，否则为 false。suggestions 给 2–3 条可以直接点的回答，用用户第一人称写。什么都不缺时，reply 写一句简短的“好，我这就去查”即可。
3）用户明确说出的长期习惯（比如“我不爱早起”“怕人多”“平时尽量坐高铁”）放进 profileChanges，quote 必须是本轮用户原话；出行五项不要放进 profileChanges。`;

const NARRATE_INSTRUCTIONS = `下面是代码已经核对好的行程定稿。你用团团的口吻写给用户的那段话，只输出这段纯文本，不调用工具。
- 开头一两句说清为什么这样排：结合用户的风格、节奏和往返车次；定稿里有“取舍提醒”时坦诚讲清路上耗时和取舍。只提这趟用户原话说过的同行人，不猜谁一起去。开头平实地说安排，不自夸，不写“体验拉满”“这才是度假该有的样子”这类话。
- 定稿里有“大交通”时，去程和回程那一行写出班次号和时刻；有查询时价格就顺口带上，说明是查询时的价、还没订。
- 然后逐天写，用页面认得的排版：单独一行“第1天 · 12月6日”，单独一行时段（上午、中午、下午、傍晚、晚上，只写有安排的），每个地点一行“· 地点名｜一两句口语”，说清看什么、怎么走、吃什么。只写定稿里有的地点，天数、日期、顺序和归属都不改；备选区的地点如果提到，要说明放在了备选区。
- 末尾最多三条以“※ ”开头的出发前提醒，只写实用、确定的事（穿衣、证件、交通卡这类），拿不准的当地规矩和风俗不写；再顺口提一句觉得顺眼就点下方确认保存。
- 定稿里出发日还没定时：逐天只写“第1天”这样的天数、不写日期，开头或提醒里顺口说一句定了日子我再帮你查车票航班。
- 票价、车次、时刻、温度只用定稿里给的数字，没有的不编；不说“资料里”“参考资料显示”；不说已经保存或已经订好；不替用户假设工作或作息。`;

function callSignal(kit, ms) {
  return AbortSignal.any([kit.deadline, AbortSignal.timeout(ms)]);
}

// Stages are isolated. A schedule repair or follow-up continues the same session.
async function callModel(kit, stage, messages, tools, { thinking, toolName, timeoutMs, onArguments, session = createModelSession(kit.resolved, kit.key) }) {
  kit.checkDeadline();
  return session.complete(messages, tools, callSignal(kit, timeoutMs), kit.resolved.reasoningEffort === 'auto' ? 'medium' : kit.resolved.reasoningEffort,
    { thinking, toolName, stage, meter: kit.meter, onArguments });
}

async function callText(kit, stage, messages, { timeoutMs, maxTokens }) {
  kit.checkDeadline();
  const result = await kit.helpers.completePlainText(kit.resolved, kit.key, messages, callSignal(kit, timeoutMs), { thinking: false, maxTokens, stage, meter: kit.meter });
  return result.text;
}

// A network failure is retried once while the overall time budget lasts; a
// stop for the time budget itself is not.
async function retryOnce(kit, fn) {
  try { return await fn(); }
  catch (error) {
    kit.checkDeadline();
    rethrowMeterError(error);
    if (/^AGENT_PROVIDER_4/.test(error?.code || '') || /^HTTP_4/.test(error?.message || '')) throw error;
    if (error?.status && error.status < 500 && error.code !== 'AGENT_TIMEOUT') throw error;
    return fn();
  }
}

// qwen3.8-flash 偶尔把一个字段写坏（2026-11-29 实测：`"origin": ,` 和 `"origin": 杭州`），整段 JSON 就解析不了、
// 已经读到的日期也跟着丢。只补这两种：冒号后面直接是逗号或括号的当作 null；冒号后面是没加引号的一段字，补上引号。
const emptyValue = text => text.replace(/:\s*(?=[,}\]])/g, ': null');
const bareWords = text => text.replace(/:\s*(?![\s"{[\-\d]|true\b|false\b|null\b)([^,}\]\n"]+?)\s*(?=[,}\]])/g, (_, word) => `: ${JSON.stringify(word)}`);
export function parseToolArguments(raw) {
  const text = String(raw || '{}');
  for (const candidate of [text, emptyValue(text), bareWords(emptyValue(text))]) {
    try {
      const args = JSON.parse(candidate);
      return args && typeof args === 'object' && !Array.isArray(args) ? args : null;
    } catch { /* 试下一种 */ }
  }
  return null;
}
function parseArgs(call) {
  return parseToolArguments(call?.function?.arguments);
}

// Lookups run through the same query functions as the chat loop, shown in the
// activity list the same way.
async function lookup(kit, name, args) {
  const activity = kit.startActivity(name, args);
  const startedAt = Date.now();
  let result;
  try { result = await kit.queryTool(name, args); }
  catch (error) { rethrowMeterError(error); kit.checkDeadline(); result = { status: 'unavailable', error: String(error?.message || '查询没有完成').slice(0, 200) }; }
  kit.recordTool({ stage: 'prefetch', name, durationMs: Date.now() - startedAt, status: result?.error ? 'error' : result?.status || 'ok', ...(result?.cached ? { cached: true } : {}) });
  if (activity) kit.onActivity(finishActivity(activity, result));
  return result;
}

// Trip fields are already in the brief. Only the selected hotel's
// verified membership terms belong in a plan, never a list of raw tiers.
function planningPreferences(kit) {
  return kit.context.travelerProfile.entries
    .filter(({ key }) => !/^(?:trip|loyalty)\./.test(key))
    .map(({ key, value }) => ({ key, value }));
}

function activeBrief(kit) {
  return (kit.base ? kit.context.currentTripBrief : kit.context.planningBrief) || kit.context.planningBrief;
}

function quoteIn(quote, text) {
  return typeof quote === 'string' && quote.trim().length >= 1 && saidInConversation(quote.trim(), text);
}

async function saveChanges(kit, changes) {
  const valid = changes.filter(change => change && quoteIn(change.quote, kit.data.input));
  if (!valid.length || !kit.context.profileMemoryAvailable) return;
  try { await kit.updateProfile(valid); } catch { /* 存不了一条偏好，不该让整份行程作废。 */ }
}

// Exclude cities only mentioned as a departure, including a superseded one.
function findDestination(kit, text, modelDestination = '') {
  const origin = spokenOrigin(text)?.city || activeBrief(kit).origin;
  const words = destinationText(text.split('\n').map(line => {
    const said = spokenOrigin(line);
    return (said ? line.replace(said.quote, ' ') : line)
      .replace(/(?:不再|不想|不要|不是|不|并非|取消)(?:从|在|去)?[\p{Script=Han}]{2,6}出发/gu,' ');
  }).join('\n'));
  const hit = Object.keys(REGION_CITIES).find(region => words.includes(region));
  if (hit) return hit;
  const province = PROVINCES.find(place => words.includes(place) && !words.includes(place + '市'));
  const hints = extractHintsFromConversation(words, { origin }, null);
  if (province && (!hints.destination || materialLibrary.findCards({ regionId: province }).some(card => card.cityName === hints.destination))) return province;
  if (hints.destination) return hints.destination;
  let named = null, at = -1;
  for (const place of LIBRARY_PLACES) {
    const index = words.lastIndexOf(place);
    if (index > at && normalizeCityName(place) !== normalizeCityName(origin)) { named = place; at = index; }
  }
  if (named) return named;
  if (modelDestination) return normalizeCityName(modelDestination) || modelDestination;
  return kit.context.selectedDestination?.cityName || kit.currentDestination || null;
}

// “歇两晚”“住 4 晚”“五天四夜”都按入住到退房的日历天数排。
function stayNights(text) {
  const match = [...String(text || '').matchAll(/(?:住|歇|[一二两三四五六七八九十\d]+\s*天)\s*([一二两三四五六七八九十\d]+)\s*[晚夜]/g)].at(-1);
  const count = parseSpokenDays(match?.[1]);
  return count >= 1 && count <= 20 ? { count, quote: match[0] } : null;
}

// ① 接待：代码先读，读不全再请一次不带思考的小调用；读到的五项当场存进档案。
async function intake(kit) {
  const userText = kit.base ? kit.conversationText : kit.newTripText;
  const spoken = extractSpokenBrief(kit.data.input);
  const origin = spokenOrigin(userText);
  const codeChanges = [];
  const requested = kit.context.tripMode;
  // 点了卡片「就住这家」一定是 Staycation；上一轮已自动判成 Staycation 的，这轮没有明确要逛的说法就接着按它走，不再让模型重猜。
  const chose = kit.context.stayChoice ? { mode: 'stay', manual: requested.manual, switched: requested.manual && requested.mode !== 'stay', reason: 'choice' } : null;
  const carried = requested.mode === 'stay' && !requested.manual ? { mode: 'stay', manual: false, switched: false, reason: 'carried' } : null;
  const decided = chose ?? tripModeFromSignals(requested, kit.data.input)
    ?? tripModeFromSignals(requested, userText) ?? carried;
  let tripMode = decided;
  const nights = stayNights(userText);
  const rough = roughTripDate(userText);
  const stayNightsNow = decided?.mode === 'stay' && stayNights(kit.data.input);
  for (const field of ['startDate', 'dayCount', 'intensity', 'style']) {
    if (field === 'dayCount' && stayNightsNow) { codeChanges.push({ action: 'set', key: FIELD_KEYS.dayCount, category: BRIEF_FIELDS[FIELD_KEYS.dayCount].category, value: String(stayNightsNow.count + 1), quote: stayNightsNow.quote }); continue; }
    if (spoken[field] == null || !spoken.quotes?.[field]) continue;
    const key = FIELD_KEYS[field];
    const normalized = normalizeBriefValue(key, String(spoken[field]));
    if (normalized.value) codeChanges.push({ action: 'set', key, category: BRIEF_FIELDS[key].category, value: normalized.value, quote: spoken.quotes[field] });
  }
  const overrides = Object.fromEntries(codeChanges.map(change => {
    const field = BRIEF_FIELDS[change.key].field;
    return [field, field === 'dayCount' ? Number(change.value) : change.value];
  }));
  // The origin is long-term memory, but “这次上海出发” said for this trip wins over it.
  if (origin) overrides.origin = origin.city;
  const remembered = kit.context.travelerProfile.entries.find(entry => entry.key === 'trip.origin')?.value;
  if (origin && normalizeCityName(origin.city) !== normalizeCityName(remembered)) {
    codeChanges.push({ action: 'set', key: 'trip.origin', category: 'transport', value: origin.city, quote: origin.quote });
  }
  await saveChanges(kit, codeChanges);
  let destination = findDestination(kit, userText);
  function brief() {
    const known = activeBrief(kit);
    const merged = { ...known, ...overrides };
    if (tripMode?.mode === 'stay') {
      merged.origin = overrides.origin || origin?.city || destination || null;
      merged.style ??= 'Staycation';
      merged.intensity ??= '轻松';
      merged.dayCount = nights ? nights.count + 1 : merged.dayCount ?? 2;
    } else if (merged.startDate == null && rough) {
      // 用户说了日子没定或大概时间：不再追问哪天，按天数排，大概的时间留给排程和讲述看季节。
      merged.dateOpen = true;
      if (rough.roughDate) merged.roughDate = rough.roughDate;
    }
    return merged;
  }
  const missing = () => {
    const known = brief();
    const fields = Object.keys(FIELD_KEYS).filter(field => known[field] == null && !(field === 'origin' && tripMode?.mode === 'stay') && !(field === 'startDate' && known.dateOpen)).map(field => FIELD_LABELS[field]);
    // Staycation 排之前先把每晚预算问清楚：挑哪一档酒店全看它。
    return tripMode?.mode === 'stay' && !stayBudgetKnown(userText, nights) ? [...fields, '每晚预算'] : fields;
  };
  const needed = missing();
  if (!needed.length && destination) return { brief: brief(), destination, tripMode: decided ?? tripModeFromHint(), ask: null };
  // These controls and their copy are chosen by the server. Do not pay for a
  // free-text answer that would immediately be discarded.
  if (tripMode?.mode === 'stay' && destination && needed.length === 1 && needed[0] === '每晚预算' &&
      !/记住|会员|平时|习惯|过敏|忌口/.test(kit.data.input)) {
    return askForDetails(brief(), destination, tripMode, needed, {}, false, kit.data.input);
  }
  const onlyFormFields = needed.length && needed.every(label => [FIELD_LABELS.startDate, FIELD_LABELS.dayCount, FIELD_LABELS.origin].includes(label));
  const askLocation = needed.includes(FIELD_LABELS.origin);
  if (destination && onlyFormFields && !/平时|每次|一直|记住|以后|会员|白金|金卡|黑卡|钻石|过敏|忌口/.test(kit.data.input)
      && (!askLocation || !/(?:出发地|从.{1,8}(?:去|到|出发)|我在|人在|住在|家在|坐车|我住)/.test(kit.data.input))
      && (tripMode || !/酒店|民宿|度假|温泉|泡澡|躺平/.test(userText))) {
    return askForDetails(brief(), destination, tripMode ?? tripModeFromHint(), needed, {
      askLocation, ...(askLocation ? {reply:'你从哪座城市出发呀？我好把来回的时间一起算进去。'} : {}),
    }, false, kit.data.input);
  }

  kit.onProgress('model');
  const field = description => ({ type: 'object', properties: { value: { type: 'string', description }, quote: { type: 'string', description: '用户原话里支持这一项的连续片段，逐字摘录；没说过就留空。' } }, required: ['value', 'quote'], additionalProperties: false });
  const readTool = { type: 'function', function: { name: 'read_trip_request', description: '交出读到的出行需求、要问用户的话和用户说出的长期习惯。', parameters: { type: 'object', additionalProperties: false, required: ['destination', 'origin', 'startDate', 'dayCount', 'style', 'intensity', 'reply', 'suggestions', 'askLocation', 'profileChanges'], properties: {
    mode: { type: 'string', enum: ['explore', 'stay', 'unclear'], description: '只想找个酒店住着放松、不安排景点选 stay；想逛城市、看景点或排多天路线选 explore；看不出来选 unclear。' },
    destination: { type: 'string', description: '目的地城市或地区，如“潮汕”“厦门”“云南”；还没定就留空。' },
    origin: field('出发城市名'), startDate: field('YYYY-MM-DD'), dayCount: field('1–21 的整数'), style: field('简短的风格概括'), intensity: field('轻松、适中或紧凑'),
    reply: { type: 'string' }, suggestions: { type: 'array', items: { type: 'string' }, maxItems: 3 }, askLocation: { type: 'boolean' },
    profileChanges: kit.helpers.profileChangesSchema,
  } } } };
  const known = brief();
  const messages = [
    { role: 'system', content: PERSONA },
    { role: 'system', content: INTAKE_INSTRUCTIONS + (decided?.mode === 'stay' ? '\n' + STAY_INTAKE_NOTE : '') + '\n\n' + kit.helpers.conversationInstructions + '\n用户的表达偏好：' + kit.helpers.toneInstructions[kit.context.tone] + (kit.context.emoji ? '可自然使用少量表情。' : '不要使用 emoji 或颜文字。') },
    { role: 'user', content: JSON.stringify({ today: kit.today, userWords: userText, currentMessage: kit.data.input, known: { destination, origin: known.origin, startDate: known.startDate, dayCount: known.dayCount, style: known.style, intensity: known.intensity }, missing: missing(), travelerProfile: planningPreferences(kit) }) },
  ];
  const payload = await retryOnce(kit, () => callModel(kit, 'intake', messages, [readTool], { thinking: false, toolName: 'read_trip_request', timeoutMs: PLAN_CALL_MS.intake }));
  const args = parseArgs((payload.message?.tool_calls || []).find(call => call.function?.name === 'read_trip_request')) || {};
  tripMode = decided ?? tripModeFromHint(args.mode);
  const modelChanges = [];
  for (const [field, key] of Object.entries(FIELD_KEYS)) {
    const value = str(args[field]?.value, 80), quote = str(args[field]?.quote, 200);
    const replacesOrigin = field === 'origin' && !origin && quoteIn(quote, kit.data.input) && normalizeCityName(value) !== normalizeCityName(brief().origin);
    if (Object.hasOwn(overrides, field) || !value || !quote || (activeBrief(kit)[field] != null && !replacesOrigin) || !quoteIn(quote, userText)) continue;
    const normalized = normalizeBriefValue(key, value);
    if (!normalized.value || (field === 'startDate' && normalized.value < kit.today)) continue;
    overrides[field] = field === 'dayCount' ? Number(normalized.value) : normalized.value;
    if (quoteIn(quote, kit.data.input)) modelChanges.push({ action: 'set', key, category: BRIEF_FIELDS[key].category, value: normalized.value, quote });
  }
  if (tripMode.mode === 'stay' && nights) {
    const index = modelChanges.findIndex(change => change.key === FIELD_KEYS.dayCount);
    if (index >= 0) modelChanges.splice(index, 1);
    if (quoteIn(nights.quote, kit.data.input)) modelChanges.push({ action: 'set', key: FIELD_KEYS.dayCount, category: BRIEF_FIELDS[FIELD_KEYS.dayCount].category, value: String(nights.count + 1), quote: nights.quote });
  }
  const habits = Array.isArray(args.profileChanges) ? args.profileChanges.filter(change => change && !String(change.key || '').startsWith('trip.')) : [];
  await saveChanges(kit, [...modelChanges, ...habits]);
  destination ||= findDestination(kit, userText, str(args.destination, 40));
  const still = missing();
  if (!destination && !still.includes('目的地')) still.unshift('目的地');
  if (!still.length) return { brief: brief(), destination, tripMode, ask: null };
  // 模型是在得知微度假默认项之前写的追问；只问最终仍缺的项。
  const inferredStay = !decided && tripMode.mode === 'stay';
  return askForDetails(brief(), destination, tripMode, still, args, inferredStay, kit.data.input);
}

function askForDetails(known, destination, tripMode, still, args, inferredStay, input) {
  // Staycation 缺入住日期时不用文字问：回复里出一张日历 + 滚轮的填表卡；预算等下一轮再问。
  const needsDates = tripMode.mode === 'stay' && destination && still.includes(FIELD_LABELS.startDate);
  if (needsDates) return { brief: known, destination, tripMode, ask: { reply: '挑一下哪天入住、住几晚，我接着就去查。', suggestions: [], askLocation: false, form: { kind: 'stay-dates', checkIn: known.startDate || null, nights: Math.max(1, (known.dayCount || 2) - 1) } } };
  // 探索旅行缺出发日或天数时也不用文字问：回复下面出一张「出发日 + 玩几天」的卡，日子没定只选天数就行。
  const dateFields = [FIELD_LABELS.startDate, FIELD_LABELS.dayCount];
  if (tripMode.mode !== 'stay' && destination && still.some(item => dateFields.includes(item))) {
    const others = still.filter(item => !dateFields.includes(item));
    const formHint = known.dayCount && !known.startDate
      ? '下面已经选好' + known.dayCount + '天了，挑个出发日就行。没定的话也可以先排。'
      : known.startDate ? '下面选一下玩几天，我接着就排。'
        : '下面选一下哪天出发、玩几天，日子还没定的话，只选天数就行。';
    return { brief: known, destination, tripMode, ask: {
      reply: others.length ? `${destination}这趟我来排，先跟你确认一下${others.join('、')}。${formHint}` : formHint,
      suggestions: others.length && !inferredStay && Array.isArray(args.suggestions)
        ? args.suggestions.map(value => str(value, 120)).filter(value => value && !/[号日天月周]|哪天|几号/.test(value)).slice(0, 3) : [],
      askLocation: !known.origin && args.askLocation === true,
      form: { kind: 'trip-dates', startDate: known.startDate || null, dayCount: known.dayCount || null },
    } };
  }
  const onlyBudget = still.length === 1 && still[0] === '每晚预算';
  const modelReply = inferredStay || onlyBudget ? '' : str(args.reply, 4000);
  const reply = onlyBudget ? STAY_BUDGET_ASK
    : modelReply && !asksKnownOrigin(modelReply, known.origin, input) ? modelReply
    : `这趟${destination ? `${destination}` : ''}我来帮你排～还想跟你确认一下${still.join('、')}，你说一下我就开始查。`;
  return { brief: known, destination, tripMode, ask: {
    reply,
    suggestions: onlyBudget ? STAY_BUDGET_CHOICES : (!inferredStay && Array.isArray(args.suggestions) ? args.suggestions : []).map(value => str(value, 120)).filter(Boolean).slice(0, 3),
    askLocation: tripMode.mode !== 'stay' && !known.origin && args.askLocation === true,
  } };
}

function destinationCities(destination, userText, brief) {
  if (REGION_CITIES[destination]) return REGION_CITIES[destination];
  const counts = new Map();
  for (const card of materialLibrary.findCards({ regionId: normalizeCityName(destination) })) {
    counts.set(card.cityName, (counts.get(card.cityName) || 0) + 1);
  }
  if (counts.size > 1) {
    const named = [...counts.keys()].filter(city => userText.includes(city) && (city !== brief.origin || userText.includes('去' + city)));
    if (named.length) return named.sort((a,b) => userText.indexOf(a) - userText.indexOf(b));
    // A relaxed photo trip needs a coherent route before we request fares.
    // Splits and explicitly named cities still take precedence.
    if (destination === '云南' && /出片|拍照|摄影|慢游|轻松|不赶/.test(userText) && brief.dayCount <= 6) {
      return brief.dayCount <= 3 ? ['大理'] : ['大理', '丽江'];
    }
    return [...counts.entries()].sort((a,b) => b[1] - a[1]).slice(0, 3).map(([city]) => city);
  }
  return [destination];
}

// A railway station, a title or the origin alone cannot prove a visit.
// For a region without local coverage, leave the city choice to the planner.
function verifyDestination(kit, plan, proposal) {
  const { destination, cities } = plan;
  const region = PROVINCES.includes(destination);
  const catalog = region ? materialLibrary.findCards({ regionId: destination }).map(card => card.cityName) : [];
  const expected = new Set([destination, ...cities, ...catalog].map(catalogCity));
  const stops = proposal.items.filter(item => ['place', 'food', 'rest'].includes(item.type));
  const routeError = mismatchedArrival(stops, cities);
  if (routeError) throw kit.helpers.failure(routeError, 502, 'INVALID_TOOL_ARGUMENTS');
  const sights = stops.filter(item => item.type === 'place');
  if (!plan.stay && !/再去一次|去两次|多去几次|回访|重游|每天都去|反复去|分两天(?:逛|玩|看)|重复打卡/.test(kit.activeUserText())) {
    for (const [i, stop] of sights.entries()) {
      if (/酒店|民宿|客栈|旅店|旅馆|青旅|度假村|入住|退房/.test(stop.name) || stop.name === plan.lodging) continue;
      const previous = sights.slice(0, i).find(other => other.day !== stop.day &&
        catalogCity(other.cityName) === catalogCity(stop.cityName) && sameScheduledPlace(other, stop));
      if (previous) throw kit.helpers.failure(stop.name + '已在第' + (previous.day + 1) + '天游览，请把第' +
        (stop.day + 1) + '天的重复景点换成同城另一处。回住处休息用 rest。', 502, 'INVALID_TOOL_ARGUMENTS');
    }
  }
  if (region && !catalog.length) return;
  const visits = sights.length ? sights : stops;
  if (!visits.some(item => expected.has(catalogCity(item.cityName)))) {
    throw kit.helpers.failure('用户要去' + destination + '，实际游览地点不在目的地。请按目的地重新安排每天的卡片。', 502, 'INVALID_TOOL_ARGUMENTS');
  }
}

function feasibilityFor(kit, plan) {
  return assessPreTripFeasibility({
    origin: plan.brief.origin, destination: plan.cities[0], startDate: plan.brief.startDate, dayCount: plan.brief.dayCount,
    intensity: plan.brief.intensity, brief: plan.brief, travelerProfile: kit.context.travelerProfile, userText: kit.activeUserText(),
    transportOptions: plan.transport?.outbound || kit.flyaiOptions, mustVisitCandidates: [],
  });
}

const compactOption = option => ({ mode: option.mode, transportNo: option.transportNo, from: option.from, to: option.to, departure: option.departure, arrival: option.arrival, durationMinutes: option.durationMinutes, lowestPrice: option.lowestPrice, sourceIds: option.sourceIds });
function compactWeather(result, city) {
  if (result?.status !== 'ok') return null;
  return { city, days: (result.days || []).map(day => ({ date: day.date, minC: day.minC, maxC: day.maxC, desc: day.desc || day.description || '' })), sourceIds: (result.sources || []).map(source => source.id) };
}

// ③ 备料：代码一次并行查齐，交出一份资料包。
const packKey = (kit, plan) => JSON.stringify([kit.cacheScope, kit.today, kit.activeUserText(), plan.destination, plan.cities, plan.brief.origin, plan.brief.startDate, plan.brief.dayCount, plan.brief.style, plan.brief.intensity, kit.context.travelPreferences, plan.stay || null, plan.lodging || null]);

// Only a retry of the same message resumes; a new message always schedules afresh.
function draftKey(kit, plan) {
  if (typeof kit.data.messageId !== 'string' || !kit.data.messageId) return null;
  return JSON.stringify([kit.data.messageId, packKey(kit, plan), kit.activeUserText(), kit.base || null,
    kit.context.travelerProfile.entries.map(entry => [entry.key, entry.value]), kit.context.creationRequirements]);
}

// Lookup results the schedule step added on top of the pack, so a resumed draft
// compiles against exactly the places and sources it was written with.
function snapshot(kit) {
  const sources = new Set(kit.sources.keys()), places = new Set(kit.places.keys()), routes = new Set(kit.routeDurationsSec.keys());
  return () => ({
    sources: [...kit.sources.values()].filter(source => !sources.has(source.id)),
    places: [...kit.places.values()].filter(place => !places.has(place.id)),
    routes: [...kit.routeDurationsSec.entries()].filter(([key]) => !routes.has(key)),
  });
}

function restore(kit, { sources = [], places = [], routes = [] }) {
  for (const source of sources) { kit.sources.set(source.id, source); kit.currentSourceIds.add(source.id); }
  for (const place of places) kit.places.set(place.id, place);
  for (const [key, seconds] of routes) kit.routeDurationsSec.set(key, seconds);
}

// Keep the providers' ranking within each mode. A full page of trains
// must not push every flight out of the five candidates (or vice versa).
export function transportChoices(rail, air, flightFirst = false) {
  const trains = rail?.options || [], flights = air?.options || [];
  const groups = flightFirst ? [flights, trains] : [trains, flights];
  const options = [];
  for (let i = 0; i < 5; i++) {
    for (const group of groups) if (group[i] && options.length < 5) options.push(compactOption(group[i]));
  }
  return options;
}

async function roundTrip(kit, plan, originFar, distance) {
  const { brief, cities } = plan;
  if (!originFar) return null;
  const returnDate = brief.startDate && addDays(brief.startDate, brief.dayCount - 1);
  const words = kit.activeUserText();
  const noAir = /不(?:要|想|能)?(?:坐|乘)?飞机|不飞|只(?:坐|乘|考虑)高铁|只(?:坐|乘|考虑)火车/.test(words);
  const noRail = /不(?:要|想|能)?(?:坐|乘)?(?:火车|高铁)|只(?:坐|乘|考虑)飞机/.test(words);
  const flightFirst = /(?:优先|想|希望|只)(?:坐|乘)?飞机|飞机优先|优先飞/.test(words);
  const useAir = !noAir && (noRail || flightFirst || distance == null || distance > 700 || /航班|飞机|机票/.test(words));
  const leg = async (origin, destination, depDate, direction) => {
    if (!depDate) return [];
    const params = { origin, destination, depDate };
    const [rail, air] = await Promise.all([
      noRail ? null : lookup(kit, 'search_train', params),
      useAir ? lookup(kit, 'search_flight', params) : null,
    ]);
    const wake = kit.context.feasibility?.wakePreference?.earliestLeaveMinute;
    const trains = daytimeOptions(rail?.options, depDate, direction, wake ? wake + 60 : 0);
    const flights = daytimeOptions(air?.options, depDate, direction, wake ? wake + 120 : 0);
    const preferAir = flightFirst || (flights.length && !/优先高铁|高铁优先/.test(words) &&
      !trains.some(option => option.durationMinutes != null && option.durationMinutes <= 300));
    return transportChoices({ options: trains }, { options: flights }, preferAir);
  };
  const end = kit.context.creationRequirements?.cityDays?.at(-1)?.city || (cities.length === 2 ? cities[1] : cities[0]);
  const [outbound, back] = await Promise.all([leg(brief.origin, cities[0], brief.startDate, 'outbound'), leg(end, brief.origin, returnDate, 'return')]);
  return { outbound, return: back, returnDate, firstCity: cities[0], lastCity: end, preferredMode: flightFirst || noRail ? 'flight' : 'train' };
}

async function tripWeather(kit, plan) {
  const date = plan.brief.startDate;
  if (!date || date < kit.today || date > addDays(kit.today, 2)) return [];
  const days = await Promise.all(plan.cities.slice(0, 2).map(async city => compactWeather(await lookup(kit, 'get_weather', { city, days: 3 }), city)));
  return days.filter(Boolean);
}

async function scenicStops(kit, cities, count) {
  const perCity = Math.max(3, Math.ceil(count / cities.length));
  // Rank explicitly requested landmarks before the per-city limit.
  const words = kit.activeUserText();
  const libraries = await Promise.all(cities.map(city => kit.queryTool('search_card_library', { city, limit: perCity, prioritize: words }).catch(() => null)));
  const cards = libraries.flatMap(library => (library?.cards || []).slice(0, perCity)).slice(0, count);
  return Promise.all(cards.map(async card => {
    const facts = card.knowledgePlaceId ? await lookup(kit, 'lookup_place_facts', { placeId: card.knowledgePlaceId }) : null;
    const visit = facts?.planning?.visit;
    const highlight = (facts?.facts || []).find(fact => fact.kind === 'features')?.text || '';
    return {
      name: card.name, city: card.cityName, cardId: card.id, description: clip(card.description, 90),
      ...(visit?.typicalHours ? { visitHours: visit.typicalHours } : {}), ...(visit?.timeOfDayReason ? { bestTime: clip(visit.timeOfDayReason, 70) } : {}),
      ...(highlight ? { highlight: clip(highlight, 90) } : {}),
      sourceIds: (facts?.facts || []).flatMap(fact => fact.sourceIds || []).slice(0, 2),
    };
  }));
}

// A first map result is useful only after exact name and city validation.
function locationLookups(kit) {
  const requests = new Map();
  return async (name, city) => {
    if (!kit.searchPlaces || typeof name !== 'string' || typeof city !== 'string' || !name.trim() || !city.trim()) return null;
    const key = JSON.stringify([catalogCity(city), name.trim()]);
    if (!requests.has(key)) requests.set(key, lookup(kit, 'search_places', {query:name, city})
      .then(result => result?.places?.find(place => place.canAutoLocate)?.id || null));
    return requests.get(key);
  };
}

async function supportingSearch(kit, plan, foods, places) {
  const { brief } = plan;
  const foodQuery = `${plan.destination} 本地人推荐 美食 老字号 小吃`;
  const styleQuery = `${plan.destination} ${brief.style || ''} ${kit.context.travelPreferences.avoidCrowds || /人少|小众|清静/.test(brief.style || '') ? '小众 人少 错峰' : '必去 景点 路线'}`.replace(/\s+/g, ' ');
  const words = kit.activeUserText();
  const needsFood = /美食|餐厅|老字号|小吃|吃货|当地菜|想吃|探店/.test(words);
  const topic = freshTopic(words);
  const queries = [];
  if (needsFood || !foods.some(result => result?.assets?.length) && !places.length) queries.push(foodQuery);
  if (topic || places.length < Math.min(brief.dayCount * 2, 5)) {
    queries.push(topic ? plan.destination + ' ' + topic + ' 官方 公告' : styleQuery);
  }
  return Promise.all(queries.map(query => lookup(kit, 'search_web', { query })));
}

async function prefetch(kit, plan) {
  const cacheKey = packKey(kit, plan);
  const cached = fresh(packCache.get(cacheKey));
  if (cached) {
    restore(kit, cached);
    for (const [city, result] of cached.weather) kit.weatherResults.set(city, result);
    kit.flyaiOptions.push(...cached.flyaiOptions);
    kit.metricsNote('prefetch', { reused: true });
    return cached.pack;
  }
  const { brief, cities } = plan;
  const sourcesBefore = new Set(kit.sources.keys()), placesBefore = new Set(kit.places.keys());
  const mainCity = cities[0];
  const originFar = brief.origin && !cities.some(city => normalizeCityName(city) === normalizeCityName(brief.origin));
  const distance = originFar && CITY_COORDS[normalizeCityName(brief.origin)] && CITY_COORDS[normalizeCityName(mainCity)]
    ? haversineKm(CITY_COORDS[normalizeCityName(brief.origin)], CITY_COORDS[normalizeCityName(mainCity)]) : null;
  kit.onProgress('search');
  const weather = tripWeather(kit, plan);
  const travel = roundTrip(kit, plan, originFar, distance);
  if (plan.stay) return stayPrefetch(kit, plan, { cacheKey, sourcesBefore, placesBefore, weather, travel });
  // Start local fact lookups as soon as the catalogue is ready,
  // independently of rail, flight, weather or hotel response times.
  const sights = scenicStops(kit, cities, Math.min(10, Math.max(cities.length * 3, brief.dayCount * 3, 5)));
  const food = Promise.all(cities.slice(0, 2).map(city => kit.queryTool('search_material_library', { city, category: 'food', limit: 6 }).catch(() => null)));
  const extra = Promise.all([food, sights]).then(([foods, places]) => supportingSearch(kit, plan, foods, places));
  const [weathers, transport, places, foods, web, lodging] = await Promise.all([
    weather, travel, sights, food, extra, lodgingFor(kit, plan, mainCity),
  ]);
  kit.checkDeadline();
  const pack = {
    cities, weather: weathers, transport,
    places,
    foods: foods.flatMap((result, index) => (result?.assets || []).filter(asset => !/^通用/.test(asset.dishName || asset.name))
      .slice(0, 4).map(asset => ({ foodAssetId: asset.id, name: asset.dishName || asset.name, city: cities[index] }))),
    web: web.flatMap(result => (result?.results || result?.sources || []).slice(0, 4)).map(source => ({ sourceId: source.id, title: clip(source.title, 40), excerpt: clip(source.excerpt, 220) })).slice(0, 8),
    ...(lodging ? { lodging } : {}),
  };
  keep(packCache, cacheKey, {
    pack,
    sources: [...kit.sources.values()].filter(source => !sourcesBefore.has(source.id)),
    places: [...kit.places.values()].filter(place => !placesBefore.has(place.id)),
    weather: [...kit.weatherResults.entries()], flyaiOptions: [...kit.flyaiOptions],
  });
  return pack;
}

// 探索旅行里点名了酒店（「住新新饭店」）：那家就是每晚的落脚点。飞猪查到就带上价格，查不到也按名字定位，不另找住处。
async function lodgingFor(kit, plan, city) {
  if (!plan.lodging) return null;
  const checkIn = plan.brief.startDate, checkOut = checkIn ? addDays(checkIn, Math.max(1, plan.brief.dayCount - 1)) : null;
  const [found, located] = await Promise.all([
    checkIn ? lookup(kit, 'search_hotels', { city, hotel: plan.lodging, checkIn, checkOut }) : Promise.resolve(null),
    lookup(kit, 'search_places', { query: plan.lodging, city }),
  ]);
  const poi = (located?.places || []).find(place => place.canAutoLocate)?.id || null;
  const hit = rankHotels(found?.places || [], plan.lodging)[0];
  return hit && hit.name.includes(plan.lodging.replace(/[（(].*$/, '')) ? compactHotel(hit, hit.sourceId, poi) : { name: plan.lodging, star: '', price: '', poiId: poi, sourceIds: [] };
}

async function nearbyStops(kit, library) {
  const cards = (library?.cards || []).slice(0, 3);
  return Promise.all(cards.map(async card => {
    const poi = (await lookup(kit, 'search_places', { query: card.name, city: card.cityName }))?.places?.find(place => place.canAutoLocate);
    return { name: card.name, city: card.cityName, poiId: poi?.id || null, cardId: card.id, description: clip(card.description, 90) };
  }));
}

// ③ 备料（微度假）：飞猪挑酒店、定位核心酒店、查它有哪些能玩的设施，周边只备两三处。
async function stayPrefetch(kit, plan, { cacheKey, sourcesBefore, placesBefore, weather, travel }) {
  const { brief, cities, stay } = plan;
  const mainCity = cities[0];
  const checkOut = addDays(brief.startDate, Math.max(1, brief.dayCount - 1));
  const [found, library, alternatives] = await Promise.all([
    stay.choice ? Promise.resolve({ places: [stay.choice] }) : lookup(kit, 'search_hotels', { city: mainCity, budget: stay.budget, checkIn: brief.startDate, checkOut, ...(stay.hotel ? { hotel: stay.hotel } : {}) }),
    kit.queryTool('search_card_library', { city: mainCity, limit: 6 }).catch(() => null),
    // 点名了酒店时，再按预算挑几家当备选，讲述时能说出具体的名字和价位。
    stay.hotel && !stay.choice ? lookup(kit, 'search_hotels', { city: mainCity, budget: stay.budget, checkIn: brief.startDate, checkOut }) : Promise.resolve(null),
  ]);
  kit.checkDeadline();
  // 点名的那家排第一，备选和第一轮同一套规则（市中心高端五星优先、民宿公寓靠后）。
  const hotels = rankHotels(rankStayCandidates([...(found?.places || []), ...(alternatives?.places || []).filter(place => !(found?.places || []).some(hit => hit.id === place.id))], mainCity), stay.hotel);
  const main = hotels[0];
  const hotelName = stay.hotel && (!main || !main.name.includes(stay.hotel.replace(/[（(].*$/, ''))) ? stay.hotel : main?.name || '';
  kit.onProgress('places');
  const details = hotelName ? lookup(kit, 'search_web', { query: hotelFacilitiesQuery(hotelName), count: 4 }) : null;
  const location = hotelName ? lookup(kit, 'search_places', { query: hotelName, city: mainCity }) : null;
  const [weathers, transport, located, facts, places] = await Promise.all([
    weather, travel, location, details, nearbyStops(kit, library),
  ]);
  const hotelPoi = (located?.places || []).find(place => place.canAutoLocate)?.id || null;

  const mainHotel = main && hotelName === main.name ? compactHotel(main, main.sourceId, hotelPoi) : { name: hotelName, star: '', price: '', poiId: hotelPoi, sourceIds: [] };
  const pack = {
    cities, scenario: 'staycation', weather: weathers, transport,
    hotels: hotelName ? [mainHotel, ...hotels.filter(hotel => hotel.name !== hotelName).slice(0, 3).map(hotel => compactHotel(hotel, hotel.sourceId))] : [],
    hotelFacts: matchingHotelSources(hotelName, facts?.results || facts?.sources || []).slice(0, 4)
      .map(source => ({ sourceId: source.id, title: clip(source.title, 40), excerpt: clip(source.excerpt, 220) })),
    places, foods: [], web: [],
  };
  keep(packCache, cacheKey, {
    pack,
    sources: [...kit.sources.values()].filter(source => !sourcesBefore.has(source.id)),
    places: [...kit.places.values()].filter(place => !placesBefore.has(place.id)),
    weather: [...kit.weatherResults.entries()], flyaiOptions: [...kit.flyaiOptions],
  });
  return pack;
}

// ④ 排程：资料不足可补查一轮，格式或约束不符修正一次。
async function schedule(kit, plan, pack, resumeKey) {
  const { helpers } = kit;
  const added = snapshot(kit);
  const locate = locationLookups(kit);
  const format = createScheduleFormat(kit, plan, pack, locate);
  // A complex plan can request a route, so it still needs verified map IDs
  // before scheduling. A covered plan can locate the chosen stops in parallel.
  if (!plan.stay && !format.quick) {
    pack = { ...pack, places: await Promise.all(pack.places.map(async place => ({
      ...place, poiId: await locate(place.name, place.city),
    }))) };
  }
  const session = createModelSession(kit.resolved, kit.key);
  const submit = { type: 'function', function: { name: 'submit_itinerary', description: '交出每天的行程卡片。', parameters: format.parameters } };
  // 知识库没收录这座城时不给“查景点资料”，免得白跑一次。
  const knowledge = pack.places.some(place => place.visitHours || place.highlight);
  const lookups = helpers.toolDefs.filter(tool => ['search_places', 'get_route', ...(knowledge ? ['lookup_place_facts'] : []), 'search_web'].includes(tool.function.name));
  const messages = [
    { role: 'system', content: format.instructions },
    { role: 'user', content: JSON.stringify({
      today: kit.today, userWords: kit.activeUserText(), destination: plan.destination,
      brief: { origin: plan.brief.origin, startDate: plan.brief.startDate || null, dayCount: plan.brief.dayCount,
        style: plan.brief.style, intensity: plan.brief.intensity, companions: plan.brief.companions || null,
        ...(plan.brief.startDate
          ? { weekdays: Array.from({ length: plan.brief.dayCount }, (_, i) => WEEKDAYS[new Date(addDays(plan.brief.startDate, i) + 'T00:00:00Z').getUTCDay()]) }
          : { roughTime: plan.brief.roughDate || '还没定' }) },
      travelPreferences: kit.context.travelPreferences, travelerProfile: planningPreferences(kit),
      creationRequirements: kit.context.creationRequirements, feasibility: kit.context.feasibility || null, pack: format.input(pack), ...(plan.perks?.benefits.length ? { perks: { benefits: plan.perks.benefits } } : {}),
      ...(kit.base ? { replacing: { title: kit.base.title, cityName: kit.base.cityName, dayCount: kit.base.dayCount } } : {}),
    }) },
  ];
  kit.onProgress('draft');
  let repairCode = null, looked = false, nudged = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const tools = looked || repairCode || format.quick ? [submit] : [submit, ...lookups];
    // Repair a malformed response with the same fast model. A conflict
    // in the route, constraints or evidence still calls for full planning.
    const useFast = format.quick && (!repairCode || repairCode === 'INVALID_SCHEDULE_FORMAT');
    const [payload] = await Promise.all([
      retryOnce(kit, () => callModel(kit, 'schedule', messages, tools, {
        timeoutMs: PLAN_CALL_MS.schedule, toolName: tools.length === 1 ? 'submit_itinerary' : undefined,
        session, onArguments: format.onArguments, ...(useFast ? { thinking: false } : {}),
      })),
      attempt === 0 ? Promise.all(format.mentioned.map(place => locate(place.name, place.city))) : null,
    ]);
    const message = payload.message || {};
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const reasoning = typeof message.reasoning_content === 'string' && message.reasoning_content ? { reasoning_content: message.reasoning_content } : {};
    if (!calls.length) {
      if (nudged) throw helpers.failure('这次没能排出行程卡片，你的行程没有动过，再发一次试试。', 502, 'AGENT_NO_RESULT');
      nudged = true;
      messages.push({ role: 'assistant', content: typeof message.content === 'string' ? message.content : '', ...reasoning });
      messages.push({ role: 'system', content: '请调用 submit_itinerary 交出卡片，不要只写文字。' });
      continue;
    }
    messages.push({ role: 'assistant', content: typeof message.content === 'string' ? message.content : null, tool_calls: calls, ...reasoning });
    const submitted = calls.find(call => call.function?.name === 'submit_itinerary');
    if (submitted) {
      const args = parseArgs(submitted);
      let phase = 'format';
      try {
        format.normalize(args);
        if (format.quick && !plan.stay && Array.isArray(args.items)) {
          const words = kit.activeUserText();
          const stops = args.items.filter(item => item.type === 'place' ||
            (item.type === 'rest' || item.type === 'food') && item.name && words.includes(item.name));
          await Promise.all(stops.slice(0, 24).map(async item => {
            const city = item.cityName || args.cityName;
            if (typeof city !== 'string' || typeof item.name !== 'string') return;
            const matches = pack.places.filter(place => place.name === item.name && catalogCity(place.city) === catalogCity(city));
            // A tea stop at a named landmark may be classified as food or rest.
            // Locate only a unique same-city match. Keep real meals and breaks.
            if (item.type !== 'place') {
              if (matches.length !== 1 || kit.context.creationRequirements.restDays.includes(item.dayNumber) ||
                  stops.some(stop => stop !== item && stop.type === 'place' && stop.name === item.name &&
                    catalogCity(stop.cityName || args.cityName) === catalogCity(city))) return;
              const visit = item.type === 'rest' || !item.foodAssetId &&
                /茶室|喝茶|茶馆|品茶|茶园|喝杯|参观|游览|散步|走走|拍照|歇脚/.test(item.time) &&
                !/吃饭|用餐|午餐|午饭|中饭|晚餐|晚饭|早餐|早饭|餐厅|饭店|农家菜|小吃|美食/.test(words + ' ' + item.time);
              if (visit && /打卡|逛|游览|参观|想去|想看/.test(words) && !/休息|歇脚|留白|放空/.test(words)) item.type = 'place';
            }
            if (item.type === 'place' && !item.cardId && matches.length === 1) item.cardId = matches[0].cardId;
            if (!item.poiId || !kit.places.has(item.poiId)) {
              const verified = await locate(item.name, city);
              if (verified) item.poiId = verified;
            }
          }));
        }
        phase = 'cards';
        const draft = finalize(kit, plan, args, step => { phase = step; });
        if (resumeKey) keep(draftCache, resumeKey, { args, ...added() });
        for (const call of calls) if (call !== submitted) messages.push({ role: 'tool', tool_call_id: call.id, content: '{"status":"skipped"}' });
        await saveChanges(kit, Array.isArray(args.profileChanges) ? args.profileChanges.filter(change => !String(change?.key || '').startsWith('trip.')) : []);
        return draft;
      } catch (error) {
        rethrowMeterError(error);
        kit.checkDeadline();
        const code = error.code || 'INVALID_TOOL_ARGUMENTS';
        kit.metricsNote(repairCode ? 'scheduleRejected' : 'scheduleRepair', { code, phase });
        if (repairCode) throw helpers.failure('这次排出的行程没通过检查，你的行程没有动过，换个说法再试一次。', 502, 'AGENT_INVALID_RESULT');
        repairCode = code;
        kit.onProgress('repair');
        for (const call of calls) messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(call === submitted ? { error: String(error.message || '格式不正确').slice(0, 300) } : { status: 'skipped' }) });
        messages.push({ role: 'system', content: '刚才交的卡片没通过检查，按上面的具体错误修正后重新调用 submit_itinerary。' });
        continue;
      }
    }
    looked = true;
    kit.onProgress('places');
    const results = await Promise.all(calls.map(async call => {
      const args = parseArgs(call);
      const result = args && lookups.some(tool => tool.function.name === call.function?.name) ? await lookup(kit, call.function.name, args) : { error: '这一步只能补查地点、路线、景点资料或网页。' };
      return { role: 'tool', tool_call_id: call.id, content: JSON.stringify(helpers.modelView(call.function?.name, result)) };
    }));
    messages.push(...results, { role: 'system', content: '补查结束，现在调用 submit_itinerary 交出卡片。' });
    kit.onProgress('draft');
  }
  throw helpers.failure('这次没能排出行程卡片，你的行程没有动过，再发一次试试。', 502, 'AGENT_ROUND_LIMIT');
}

// 微度假：酒店卡用飞猪实拍图；酒店里的吃饭、休息没有单独地址，不算路线上的一站（画布不画步行线）。
function stayCards(proposal, plan) {
  const hotel = plan.hotels[0];
  const core = String(hotel?.name || '').replace(/[（(].*$/, '');
  const items = proposal.items.map(raw => {
    const item = stayCardText(raw, hotel, plan.hotelFacts, plan.perks?.benefits);
    if (item.type === 'place' && hotel?.photo && core && (item.name.includes(core) || core.includes(item.name))) return { ...item, photoUrl: hotel.photo };
    if (['rest', 'food'].includes(item.type) && !item.location) return { ...item, routeRole: 'context' };
    return item;
  });
  return { ...proposal, items };
}

// A forecast for the first day of the trip in the second city does not
// describe that city on the day the traveller actually arrives.
function routeWeather(weather, proposal) {
  const visits = new Map();
  for (const item of proposal.items) {
    if (!['place', 'rest', 'food'].includes(item.type)) continue;
    const city = catalogCity(item.cityName || proposal.cityName || '');
    if (!city) continue;
    if (!visits.has(city)) visits.set(city, new Set());
    if (proposal.startDate) visits.get(city).add(addDays(proposal.startDate, item.day));
  }
  if (!visits.size) return weather;
  const end = proposal.startDate && addDays(proposal.startDate, proposal.dayCount - 1);
  return weather.flatMap(entry => {
    const dates = visits.get(catalogCity(entry.city));
    if (!dates) return [];
    if (!end || !entry.days?.length) return [entry];
    const days = entry.days.filter(day => dates.has(day.date));
    if (days.length) return [{ ...entry, days }];
    // Keep an out-of-range sample only as an explicitly labelled reference.
    return entry.days.every(day => day.date < proposal.startDate || day.date > end) ? [entry] : [];
  });
}

function forecasts(kit, proposal) {
  return routeWeather([...kit.weatherResults].map(([city, result]) => ({ ...result, city })), proposal);
}

// ⑤ 定稿（同步部分）：编译卡片、接上往返交通。格式问题在这里抛出，交回排程修一次。
function finalize(kit, plan, args, markPhase) {
  const { helpers } = kit;
  const warnings = [];
  const proposalChange = { schemaVersion: 1, mode: kit.base ? 'replace' : 'create' };
  const proposal = helpers.proposeItinerary({ ...args, startDate: plan.brief.startDate, claims: [] }, kit.base, kit.places, kit.sources, warnings);
  markPhase?.('destination');
  verifyDestination(kit, plan, proposal);
  markPhase?.('requirements');
  if (!plan.stay && !kit.base && !kit.context.creationRequirements.lunch) suggestMealInGap(proposal, kit.activeUserText(), plan.fullLocalDays);
  const compiled = compileItineraryCreation(proposal, kit.context.creationRequirements, kit.base?.extras?.stash || []);
  const currentSources = new Map([...kit.sources].filter(([id]) => kit.currentSourceIds.has(id)));
  markPhase?.('transport');
  const legs = plannedLegs(compiled.proposal, args.intercity, plan.transport, currentSources);
  const intercity = attachIntercityLegs(applyProposalChange(kit.base, proposalChange, compiled.proposal), { origin: plan.brief.origin, legs, sources: currentSources });
  if (plan.stay) intercity.proposal = stayCards(intercity.proposal, plan);
  const legSources = legs.flatMap(leg => (leg.sourceIds || []).map(id => currentSources.get(id))).filter(Boolean);
  return {
    intro: str(args.intro, 200), proposal: intercity.proposal, creationSummary: compiled.creationSummary, proposalChange, intercityWarnings: intercity.warnings,
    materialWarnings: warnings.filter(warning => warning.code === 'MATERIAL_UNMATCHED'),
    locationWarnings: warnings.filter(warning => warning.code === 'LOCATION_UNCONFIRMED'),
    evidence: normalizeEvidence({ sources: [...forecasts(kit, intercity.proposal).flatMap(result => result.sources || []), ...legSources,
      ...plan.guideSources.map(id => currentSources.get(id)).filter(Boolean),
      ...(plan.hotels || []).flatMap(hotel => hotel.sourceIds || []).map(id => currentSources.get(id)).filter(Boolean)] }),
  };
}

// ⑤ 定稿（核对部分）：补景点资料，按天复核时长，超时的移进备选区。
async function review(kit, plan, draft) {
  kit.onProgress('knowledge');
  const accessByItemId = new Map();
  await attachItineraryProfiles(draft, kit.knowledgeService, { signal: kit.deadline, onLookup: kit.collect, accessByItemId });
  kit.checkDeadline();
  const reviewed = reviewDraftFeasibility(draft.proposal, draft.creationSummary, {
    origin: plan.brief.origin, brief: plan.brief, travelerProfile: kit.context.travelerProfile, userText: kit.activeUserText(),
    accessByItemId, routeDurationsSec: kit.routeDurationsSec,
  });
  return { ...draft, proposal: reviewed.proposal, creationSummary: reviewed.creationSummary };
}

// What the narrator sees: conclusions only — the final cards plus the facts that
// back them, never the lookups that led there.
export function finalSheet(proposal, summary, { brief, weather = [], feasibility = null, preferences = [], hotels = [], perks = null, tips = null } = {}) {
  const lines = [];
  lines.push(...hotelLines(hotels));
  lines.push(...perkLines(perks));
  lines.push(...stayTipLines(tips || {}));
  lines.push(`出行：${brief.origin ? `${brief.origin}出发，` : ''}${brief.startDate ? `${dateLabel(brief.startDate)}起，` : brief.roughDate ? `时间大概在${brief.roughDate}（具体哪天还没定），` : '出发日还没定，'}${proposal.dayCount}天，节奏${brief.intensity || '未定'}，风格${brief.style || '未定'}${brief.companions ? `，同行${brief.companions}` : ''}`);
  const names = new Map(proposal.items.map(item => [item.id, item.name]));
  for (const leg of proposal.extras?.connections || []) {
    if (!leg.schedule) continue;
    const { trainNo, departure, arrival } = leg.schedule;
    const price = (leg.sources || []).map(source => /查询时最低价 (¥\d+)/.exec(source.excerpt || '')?.[1]).find(Boolean);
    lines.push(`大交通：${names.get(leg.fromId) || ''}→${names.get(leg.toId) || ''} ${[trainNo, departure ? `${departure}出发` : '', arrival ? `${arrival}到` : '', leg.durationMinutes ? `约${Math.round(leg.durationMinutes / 6) / 10}小时` : '', price ? `飞猪查询时${price}/人起，未预订` : ''].filter(Boolean).join(' ')}`);
  }
  for (let day = 0; day < proposal.dayCount; day++) {
    const iso = proposal.startDate ? addDays(proposal.startDate, day) : null;
    lines.push('', `第${day + 1}天${iso ? ` · ${dateLabel(iso)}` : ''}`);
    const items = proposal.items.filter(item => item.day === day).sort((a, b) => a.period - b.period || (a.timing?.startMinute ?? 0) - (b.timing?.startMinute ?? 0));
    for (const item of items) {
      if (item.type === 'wake') continue;
      const at = item.timing?.startMinute != null ? ` ${clock(item.timing.startMinute)}` : '';
      const stay = item.timing?.durationMinutes ? `，约${Math.round(item.timing.durationMinutes / 6) / 10}小时` : '';
      const highlight = item.type === 'place' ? placeProfileHighlight(item).sentence : '';
      lines.push(`  ${PERIODS[item.period] || '上午'}${at} · ${item.name}（${{ place: '景点', food: '吃饭', rest: '休息', arrive: '到达', leave: '离开' }[item.type] || item.type}${stay}）｜${item.time || ''}${highlight ? `｜看点：${clip(highlight, 80)}` : ''}`);
    }
  }
  if (summary?.deferredItems?.length) lines.push('', `备选区（放不下，没排进当天）：${summary.deferredItems.map(item => item.name).join('、')}`);
  if (summary?.timingReview?.adjustments?.length) lines.push(`时刻已顺延：${summary.timingReview.adjustments.map(item => `${item.name} 改为 ${clock(item.timing.startMinute)}`).join('；')}`);
  if (summary?.feasibility?.earlyDepartureWarnings?.length) lines.push(`早起提醒：${summary.feasibility.earlyDepartureWarnings.map(warning => warning.message).join('；')}`);
  if (feasibility?.status === 'tight') lines.push(`取舍提醒：${feasibility.reason || '路上耗时占了不少时间，点位做了精简'}`);
  // The free forecast covers only the next three days: a trip further out gets
  // today's weather labelled as a rough reference, never as the trip's forecast.
  const tripDays = new Set(Array.from({ length: proposal.dayCount }, (_, day) => proposal.startDate ? addDays(proposal.startDate, day) : null).filter(Boolean));
  const line = (entry, day) => `${entry.city || ''}${day.date ? ` ${day.date.slice(5)}` : ''} ${temperatureRange(day)}${day.desc ? ` ${day.desc}` : ''}`;
  const ok = routeWeather(weather, proposal).filter(entry => entry.status === 'ok');
  const during = ok.flatMap(entry => (entry.days || []).filter(day => tripDays.has(day.date)).map(day => line(entry, day)));
  if (during.length) lines.push(`出行那几天的天气预报：${during.join('；')}`);
  else if (!proposal.startDate) lines.push('天气：出发日还没定，查不到那几天的预报；只按季节说穿衣，不要报具体气温');
  else {
    const now = ok.flatMap(entry => (entry.days || []).slice(0, 1).map(day => line(entry, day)));
    if (now.length) lines.push(`天气：出发日还在三天预报之外，查不到那几天的预报；眼下 ${now.join('；')}，只能当穿衣参考，不要说成出行那几天的天气`);
  }
  if (preferences.length) lines.push(`用户的习惯：${preferences.join('；')}`);
  return lines.join('\n');
}

// ⑥ 讲述：看着定稿写话，对不上的修一次，仍对不上或写不出来就用代码拼的介绍。
async function narrate(kit, plan, draft) {
  const { helpers } = kit;
  kit.onProgress('reply');
  const weatherList = forecasts(kit, draft.proposal);
  // Temperatures quoted in an earlier answer of this chat are real readings too;
  // repeating them is not a conflict with the cards.
  const recentTemps = (kit.context.recentEvidence || [])
    .flatMap(evidence => [...(evidence?.facts || []).filter(fact => fact?.kind === 'weather').map(fact => `${fact.text || ''} ${fact.quote || ''}`),
      ...(evidence?.sources || []).filter(source => source?.provider === 'wttr' || /天气预报/.test(source?.title || '')).map(source => source.excerpt || '')])
    .flatMap(value => [...String(value).matchAll(/(-?\d{1,2})\s*(?:[–—\-~至到]\s*(-?\d{1,2})\s*)?(?:℃|°C)/g)])
    .flatMap(match => [Number(match[1]), match[2] != null ? Number(match[2]) : null]).filter(Number.isFinite);
  const weatherForCheck = recentTemps.length ? [...weatherList, { status: 'ok', days: recentTemps.map(value => ({ minC: value, maxC: value })) }] : weatherList;
  // Use the final card order and corrected times. A shifted time is safe
  // only when the same consistency check as a narrated reply accepts it.
  const review = draft.creationSummary.timingReview;
  const localStay = plan.stay?.choice && kit.resolved.fastModel && !plan.transport && !plan.perks?.benefits?.length &&
    plan.hotels?.[0]?.name && !plan.tips?.message && !kit.base && draft.proposal.dayCount <= 4;
  const opening = localStay ? stayCardIntro(plan.hotels[0], draft.proposal.dayCount - 1, kit.activeUserText()) : draft.intro;
  if (opening && !review?.conflicts?.length && !draft.creationSummary.budget &&
      !draft.intercityWarnings?.length && draft.proposal.items.every(item =>
        ['leave', 'arrive'].includes(item.type) || item.time?.trim().length >= 8)) {
    const days = Array.from({ length: draft.proposal.dayCount }, (_, day) => dayLines(draft.proposal, day));
    const end = localStay ? '觉得这样舒服的话，点下面的确认就能把行程存下来。' : draft.proposal.startDate ? '觉得顺路的话，就点下面的确认把这版存下来。' : '日期定了再告诉我，我帮你看那几天的安排。觉得合适就点下面的确认存下来。';
    const unverifiedTime = /(?:[一二两三四五六七八九十\d]+点|\d{1,2}[:：]\d{2}).{0,8}(?:天黑|天亮|暗下来|日落|日出|关门|闭馆)/.test(opening);
    // The final selection can include extra stops after feasibility checks.
    const exclusive = /不(?:再)?(?:塞|排|加)(?:别的|其他|额外)|只(?:排|逛|去|玩)这(?:两|几|一)/.test(opening);
    const intro = unverifiedTime || exclusive || promisesMissingLunch(opening, draft.proposal) ? [] : [opening];
    const reminders = localStay ? plan.tips.tips.slice(0, 2).map(tip => '※ ' + tip.text) : [];
    let reply = helpers.softenPending([...intro, ...days, ...reminders, end].join('\n\n'), draft.evidence);
    if (reply.length <= 8000 && !replyConflicts(reply, draft.proposal, draft.creationSummary, weatherForCheck).length) {
      const notes = creationChangeNotes(draft.creationSummary, weatherList, [], reply, draft.proposal);
      if (notes) reply = insertCreationChangeNotes(reply, notes);
      if (reply.length <= 8000) return { reply, suggestions: buildDraftSuggestions(draft.creationSummary, [], false),
        replyCheck: { source: 'cards', initialConflicts: [], conflicts: [], attempts: [] } };
    }
  }
  const preferences = planningPreferences(kit).map(entry => entry.value).slice(0, 6);
  const sheet = finalSheet(draft.proposal, draft.creationSummary, { brief: plan.brief, weather: weatherList, feasibility: kit.context.feasibility, preferences, hotels: plan.hotels || [], perks: plan.perks || null, tips: plan.tips || null });
  const style = kit.helpers.conversationInstructions + '\n用户的表达偏好：' + helpers.toneInstructions[kit.context.tone] + helpers.lengthInstructions[kit.context.replyLength] + (kit.context.emoji ? '可自然使用少量表情，不必每条都有。' : '不要使用 emoji 或颜文字。');
  const messages = [
    { role: 'system', content: PERSONA },
    { role: 'system', content: style },
    { role: 'system', content: NARRATE_INSTRUCTIONS + (plan.stay ? '\n' + STAY_NARRATE_NOTE : '') },
    { role: 'user', content: `【用户的原话】\n${kit.activeUserText()}\n\n【行程定稿】\n${sheet}` },
  ];
  let reply = '', source = 'model', modelReply = '';
  const attempts = [];
  try { reply = helpers.softenPending(await retryOnce(kit, () => callText(kit, 'narrate', messages, { timeoutMs: PLAN_CALL_MS.narrate, maxTokens: 3200 })), draft.evidence); }
  catch (error) { rethrowMeterError(error); kit.checkDeadline(); reply = ''; }
  let conflicts = reply ? replyConflicts(reply, draft.proposal, draft.creationSummary, weatherForCheck) : ['讲述没有写出来'];
  const initialConflicts = conflicts;
  if (reply && conflicts.length) {
    const startedAt = Date.now();
    try {
      const revised = await callText(kit, 'revise', [
        { role: 'system', content: `${PERSONA}\n\n只修改下面这段行程介绍里和定稿对不上的地方，直接输出改好后的完整纯文本，保留原来的口吻和排版。不要加 Markdown 星号或井号，不说已保存或已预订；冲突提到某日期不在行程里时，直接删掉那个日期。` },
        { role: 'user', content: `【行程定稿】\n${sheet}\n\n【需要修正的地方】\n${conflicts.map((item, index) => `${index + 1}. ${item}`).join('\n')}\n\n【原来的介绍】\n${reply}` },
      ], { timeoutMs: 30000, maxTokens: 3200 });
      const cleaned = revised ? helpers.softenPending(revised, draft.evidence) : '';
      if (cleaned) { reply = cleaned; conflicts = replyConflicts(reply, draft.proposal, draft.creationSummary, weatherForCheck); source = 'model_revised'; }
    } catch (error) { rethrowMeterError(error); kit.checkDeadline(); }
    attempts.push({ conflicts, ms: Date.now() - startedAt });
  }
  if (!reply || conflicts.length) {
    modelReply = reply;
    source = 'code';
    reply = creationReplyText(draft.creationSummary, weatherList, [], draft.proposal);
  } else {
    const notes = creationChangeNotes(draft.creationSummary, weatherList, [], reply, draft.proposal);
    if (notes) reply = insertCreationChangeNotes(reply, notes);
  }
  // The discarded model text stays in the check record so a fallback can be diagnosed.
  return { reply, suggestions: buildDraftSuggestions(draft.creationSummary, [], source === 'code'), replyCheck: { source, initialConflicts, conflicts, attempts, ...(source === 'code' && modelReply ? { modelReply } : {}) } };
}

// 不可行时跳过排程，直接讲原因和调整方向。
async function explainInfeasible(kit, plan) {
  const feasibility = kit.context.feasibility;
  kit.onProgress('reply');
  let reply = '';
  try {
    reply = await retryOnce(kit, () => callText(kit, 'narrate', [
      { role: 'system', content: PERSONA },
      { role: 'system', content: kit.helpers.conversationInstructions },
      { role: 'system', content: '代码核算发现这趟按用户的条件排不下。用团团的口吻跟用户说清楚：为什么排不下（用下面给的具体时间数字），再给两三个调整方向（多加几天、改成紧凑、换近一点的地方）。不要追问出发日期、天数、风格或节奏，不要写行程，只输出纯文本。' },
      { role: 'user', content: `【用户的原话】\n${kit.activeUserText()}\n\n【核算结果】\n${JSON.stringify({ destination: plan.destination, brief: plan.brief, reason: feasibility.reason, numbers: feasibility })}` },
    ], { timeoutMs: PLAN_CALL_MS.narrate, maxTokens: 1600 }));
  } catch (error) { rethrowMeterError(error); kit.checkDeadline(); }
  reply = kit.helpers.softenPending(reply || `这趟按现在的条件排不下：${feasibility.reason} 可以多加几天、改成紧凑一点，或者换个近一点的地方，你看哪个合适？`, normalizeEvidence({}));
  return replyResult(kit, { reply, suggestions: (feasibility.suggestedOptions || []).slice(0, 3), destination: plan.destination });
}

function replyResult(kit, { reply, suggestions = [], askLocation = false, destination = '', evidence = normalizeEvidence({}) }) {
  return {
    reply, evidence, cards: [], suggestions, askLocation, destination: str(destination, 40), proposal: null,
    materialWarnings: [], locationWarnings: [], searchReports: kit.searchReports.slice(-6), knowledgeImports: kit.knowledgeImports,
    requestId: null,
  };
}

export { SCHEDULE_INSTRUCTIONS, INTAKE_INSTRUCTIONS, NARRATE_INSTRUCTIONS };

// 微度假这趟的出发地、天数、风格只对这一趟有效，页面上的标签按这趟显示。
const briefFields = brief => Object.fromEntries(['origin', 'startDate', 'dayCount', 'style', 'intensity'].filter(field => brief[field] != null).map(field => [field, brief[field]]));

const pickCard = pick => ({ id: pick.id, name: pick.name, slot: pick.slot, reason: pick.reason, downside: pick.downside, warnings: pick.warnings || [], photos: pick.photos || [],
  priceLabel: pick.priceLabel, cost: pick.cost, link: pick.link, category: pick.category, district: pick.district, address: pick.address, brand: pick.brand || '', renovated: pick.renovated || '',
  rating: pick.rating, lng: pick.lng, lat: pick.lat, city: pick.city, review: pick.review || '', package: pick.package || null });

// 会员权益只取自集团官网。套餐和单订房不一定适用于相同的日期、晚数或房型，报价由程序分别展示。
function stayPerks(kit, plan) {
  const hotel = plan.hotels?.[0];
  if (!hotel?.name) return null;
  const members = mergeMemberships(savedMemberships(kit.getRawProfile?.()), readMemberships(kit.activeUserText()));
  const benefits = stayBenefits({ name: hotel.name, brand: plan.stay.choice?.brand }, members).map(item => ({
    program: item.program, tier: item.tier,
    perks: item.perks.slice(0, 6).map(perk => ({ text: perk.text, sure: perk.guaranteed, ...(perk.note ? { note: clip(perk.note, 60) } : {}) })),
    points: item.points.slice(0, 2).map(text => clip(text, 160)),
  }));
  const nights = Math.max(1, (plan.brief.dayCount || 2) - 1), pkg = plan.stay.choice?.package, room = Number(plan.stay.choice?.cost) || null;
  const value = pkg?.price && room && hotel.name === plan.stay.choice?.name
    ? { packageTitle: pkg.title, packagePrice: pkg.price, roomPerNight: Math.round(room), nights, roomTotal: Math.round(room * nights) } : null;
  return benefits.length || value ? { benefits, value } : null;
}

export function perkLines(perks) {
  if (!perks) return [];
  const lines = [];
  for (const item of perks.benefits || []) {
    lines.push(`会员权益（${item.program} 官网写明的，用户是${item.tier}）：${item.perks.map(perk => `${perk.text}${perk.sure ? '' : '（视房态，可以申请，不是一定有）'}`).join('；')}`);
    if (item.points.length) lines.push(`积分怎么用（官网规则）：${item.points.join('；')}`);
  }
  return lines;
}

function withHotelPrices(reply, plan) {
  const value = plan.perks?.value;
  const price = plan.hotels?.[0]?.price;
  if (!value && !price && !(plan.hotels?.length && /[¥￥]\s*\d/.test(reply))) return reply;
  if (!value && /(?:查询时|查到的|刚查)/.test(reply) && /(?:没|未)(?:有)?(?:预订|订)/.test(reply)) return reply;
  let note;
  if (value) {
    const { packageTitle, packagePrice, roomPerNight, nights, roomTotal } = value;
    const total = nights > 1 ? `，按起价算，${nights} 晚约 ¥${roomTotal}` : '';
    note = `飞猪查询时单订房每晚 ¥${roomPerNight} 起${total}，还没预订。套餐「${packageTitle}」标价 ¥${packagePrice}，先确认能用的日期、晚数和房型，再看哪个合算。`;
  } else {
    note = price && !/[¥￥]\s*\d/.test(reply) ? `飞猪查询时每晚 ${price}，还没预订。` : '房价是飞猪查询时的参考价，还没预订。';
  }
  // 给酒店的话需要保持独立，便于直接复制。
  const message = plan.tips?.message;
  const at = message && reply.endsWith(message) ? reply.lastIndexOf(message) : -1;
  const split = at > 0 ? reply.lastIndexOf('\n\n', at - 1) : -1;
  return split > 0 ? insertCreationChangeNotes(reply.slice(0, split), note) + reply.slice(split) : insertCreationChangeNotes(reply, note);
}

// Staycation 第一轮：飞猪查候选 → 按三个定位挑三家 → 两条提醒，30 秒内出卡片。
async function stayPicksRound(kit, plan, destination) {
  const city = plan.cities[0] || destination;
  kit.onProgress('places');
  const checkOut = addDays(plan.brief.startDate, Math.max(1, (plan.brief.dayCount || 2) - 1));
  const model = { resolved: kit.resolved, key: kit.key, signal: kit.deadline, meter: kit.meter };
  let result;
  try { result = await buildStayPicks({ city, budget: plan.stay.budget, checkIn: plan.brief.startDate, checkOut }, { flyai: kit.config.flyai, model, signal: kit.deadline, today: kit.today }); }
  catch (error) {
    rethrowMeterError(error);
    // 飞猪没连上或没返回：照常回一句，不让这一轮报错。
    if (!error?.status) throw error;
    return { ...replyResult(kit, { reply: `飞猪这会儿没查到${city}的酒店，过一会儿再发一次试试？`, suggestions: [], destination: city }), briefPatch: briefFields(plan.brief) };
  }
  const stayPicks = result.picks.map(pick => pickCard({ ...pick, city: pick.city || city }));
  const reply = stayPicks.length
    ? `按你的预算在${city}挑了${stayPicks.length}家，${stayPicks.map(pick => pick.slot).filter(Boolean).join('、') || '各有各的好'}各一家。点开卡片看看，选中哪家我就围绕它排这一趟。`
    : `这个预算在${city}暂时没挑到合适的酒店，放宽一点预算试试？`;
  return { ...replyResult(kit, { reply, suggestions: stayPicks.length ? [] : STAY_BUDGET_CHOICES, destination: city }), stayPicks, briefPatch: briefFields(plan.brief) };
}

export async function runTripPipeline(kit) {
  const taken = await intake(kit);
  const destination = taken.destination;
  const stay = taken.tripMode.mode === 'stay';
  const finish = (candidate, check = null) => kit.finish({ briefPatch: briefFields(taken.brief), ...candidate }, check, taken.tripMode);
  if (taken.ask) {
    // ② 补齐五项：只问缺的，已知的不会出现在要问的清单里。
    const { reply, suggestions, askLocation, form } = taken.ask;
    return finish({ ...replyResult(kit, { reply: kit.helpers.softenPending(reply, normalizeEvidence({})), suggestions, askLocation, destination: destination || '' }), ...(form ? { form } : {}), }, null);
  }
  const userText = kit.base ? kit.conversationText : kit.newTripText;
  const plan = { destination, brief: taken.brief, cities: destinationCities(destination, userText, taken.brief) };
  if (stay) {
    // 微度假只围绕一座城、一家酒店；风格和节奏按酒店度假来排，不受档案里旧行程风格影响。
    plan.cities = plan.cities.slice(0, 1);
    plan.brief = { ...plan.brief, style: 'Staycation', intensity: '轻松' };
    plan.stay = readStayRequest(userText);
    const choice = kit.context.stayChoice;
    if (choice) plan.stay = { ...plan.stay, hotel: choice.name, choice };
    // 第一轮：还没定酒店时只按三个定位挑三家出卡片，不排每天的安排。
    if (!plan.stay.hotel) return finish(await stayPicksRound(kit, plan, destination), null);
  } else {
    // 探索旅行里点名的酒店只当住处：白天照常出去玩，晚上回这里。
    const named = readStayRequest(userText).hotel;
    if (named) plan.lodging = named;
  }
  const rules = creationRequirements(userText, plan.brief.dayCount);
  kit.context.creationRequirements = { ...rules, dayCount: plan.brief.dayCount, startDate: plan.brief.startDate };
  if (rules.cityDays.length) plan.cities = [...new Set(rules.cityDays.map(block => block.city))];
  const early = feasibilityFor(kit, plan);
  if (early) kit.context.feasibility = early;
  if (early?.status === 'infeasible') return finish(await explainInfeasible(kit, plan), null);
  const started = Date.now();
  const pack = await prefetch(kit, plan);
  plan.transport = pack.transport;
  plan.fullLocalDays = !kit.base && fullLocalDays(plan, userText);
  plan.guideSources = (pack.hotelFacts || pack.web).map(row => row.sourceId);
  kit.recordToolBatch('prefetch', Date.now() - started);
  if (plan.stay) {
    plan.hotels = pack.hotels || [];
    plan.hotelFacts = pack.hotelFacts || [];
    plan.perks = stayPerks(kit, plan);
    // 行前备忘：高端酒店常见、可以开口问的事，按这趟的场合挑；只在第二轮讲。
    plan.tips = stayTips({ text: kit.activeUserText(), companions: plan.brief.companions || '', hotel: { ...plan.hotels[0], slot: plan.stay.choice?.slot }, checkIn: plan.brief.startDate, nights: Math.max(1, (plan.brief.dayCount || 2) - 1), intercity: !!pack.transport });
  }
  else if (pack.lodging) plan.hotels = [pack.lodging];
  const checked = feasibilityFor(kit, plan);
  if (checked) kit.context.feasibility = checked;
  if (checked?.status === 'infeasible') return finish(await explainInfeasible(kit, plan), null);
  const resumeKey = draftKey(kit, plan);
  const saved = resumeKey && fresh(draftCache.get(resumeKey));
  let scheduled;
  if (saved) {
    restore(kit, saved);
    scheduled = finalize(kit, plan, saved.args);
    kit.metricsNote('schedule', { reused: true });
  } else scheduled = await schedule(kit, plan, pack, resumeKey);
  const draft = await review(kit, plan, scheduled);
  const told = await narrate(kit, plan, draft);
  if (resumeKey) draftCache.delete(resumeKey);
  return finish({
    reply: withHotelPrices(told.reply, plan), evidence: draft.evidence, cards: [], suggestions: told.suggestions, askLocation: false, destination: str(destination, 40),
    proposal: draft.proposal, proposalChange: draft.proposalChange, creationSummary: draft.creationSummary, intercityWarnings: draft.intercityWarnings,
    materialWarnings: draft.materialWarnings, locationWarnings: draft.locationWarnings, searchReports: kit.searchReports.slice(-6), knowledgeImports: kit.knowledgeImports,
    requestId: null, ...(plan.stay ? { briefPatch: briefFields(plan.brief) } : {}),
  }, told.replyCheck);
}
