// Pure trip feasibility & coordinate ordering calculations (G2b).
// No database, network, or mutation side effects on caller inputs.

const NUMERAL_MAP = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function parseZhInt(raw) {
  const s = String(raw || '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    return (a ? NUMERAL_MAP[a] || 1 : 1) * 10 + (b ? NUMERAL_MAP[b] || 0 : 0);
  }
  return NUMERAL_MAP[s] ?? null;
}

const PACE_BASE_HOURS = Object.freeze({
  轻松: 5,
  适中: 7,
  紧凑: 9,
});

// Major Chinese cities & tourist hubs [lng, lat] for coarse distance/intercity estimation when live search hasn't run yet.
export const CITY_COORDS = Object.freeze({
  北京: [116.4074, 39.9042], 天津: [117.2010, 39.0842], 石家庄: [114.5149, 38.0428], 秦皇岛: [119.6005, 39.9354],
  太原: [112.5489, 37.8706], 大同: [113.3001, 40.0768], 晋中: [112.7527, 37.6870], 平遥: [112.1755, 37.1892],
  呼和浩特: [111.7492, 40.8426], 沈阳: [123.4315, 41.8057], 大连: [121.6147, 38.9140], 长春: [125.3235, 43.8171],
  哈尔滨: [126.5350, 45.8038], 上海: [121.4737, 31.2304], 南京: [118.7969, 32.0603], 苏州: [120.5853, 31.2989],
  无锡: [120.3119, 31.4912], 常州: [119.9741, 31.8112], 扬州: [119.4129, 32.3942], 杭州: [120.1551, 30.2741],
  宁波: [121.5440, 29.8683], 温州: [120.6994, 27.9943], 绍兴: [120.5802, 30.0303], 湖州: [120.0868, 30.8943],
  嘉兴: [120.7555, 30.7461], 舟山: [122.2072, 29.9853], 合肥: [117.2272, 31.8206], 黄山: [118.3375, 29.7147],
  福州: [119.2965, 26.0745], 厦门: [118.0894, 24.4798], 泉州: [118.6757, 24.8741], 武夷山: [118.0353, 27.7566],
  南昌: [115.8582, 28.6829], 景德镇: [117.1784, 29.2688], 上饶: [117.9434, 28.4549], 济南: [117.1205, 36.6510],
  青岛: [120.3826, 36.0671], 烟台: [121.4479, 37.4638], 威海: [122.1204, 37.5131], 郑州: [113.6253, 34.7466],
  洛阳: [112.4540, 34.6197], 开封: [114.3076, 34.7973], 武汉: [114.3054, 30.5931], 长沙: [112.9388, 28.2282],
  张家界: [110.4792, 29.1171], 广州: [113.2644, 23.1291], 深圳: [114.0579, 22.5431], 珠海: [113.5767, 22.2707],
  佛山: [113.1214, 23.0215], 汕头: [116.6820, 23.3541], 潮州: [116.6226, 23.6569], 揭阳: [116.3728, 23.5499],
  南宁: [108.3665, 22.8170], 桂林: [110.2902, 25.2736], 阳朔: [110.4966, 24.7784], 北海: [109.1199, 21.4813],
  海口: [110.1983, 20.0440], 三亚: [109.5120, 18.2528], 重庆: [106.5516, 29.5630], 成都: [104.0657, 30.6595],
  乐山: [103.7656, 29.5521], 峨眉山: [103.4845, 29.6012], 九寨沟: [103.9186, 33.2600], 阿坝: [102.2247, 31.8994],
  甘孜: [101.9623, 30.0495], 贵阳: [106.6302, 26.6477], 安顺: [105.9476, 26.2531], 荔波: [107.8859, 25.4139],
  昆明: [102.8329, 24.8801], 大理: [100.2257, 25.5894], 丽江: [100.2330, 26.8721], 香格里拉: [99.7065, 27.8269],
  迪庆: [99.7065, 27.8269], 西双版纳: [100.7979, 22.0017], 景洪: [100.7979, 22.0017], 保山: [99.1618, 25.1120],
  腾冲: [98.4909, 25.0207], 玉溪: [102.5465, 24.3520], 普洱: [100.9726, 22.7773], 红河: [103.3756, 23.3631],
  建水: [102.8266, 23.6197], 弥勒: [103.4362, 24.4086], 文山: [104.2162, 23.3985], 怒江: [98.8567, 25.8176],
  楚雄: [101.5280, 25.0455], 曲靖: [103.7962, 25.4900], 昭通: [103.7172, 27.3382], 临沧: [100.0889, 23.8866],
  德宏: [98.5849, 24.4320], 芒市: [98.5849, 24.4320], 瑞丽: [97.8559, 24.0128], 拉萨: [91.1409, 29.6456],
  林芝: [94.3615, 29.6491], 西安: [108.9470, 34.2610], 兰州: [103.8343, 36.0611], 敦煌: [94.6616, 40.1421],
  张掖: [100.4498, 38.9259], 西宁: [101.7782, 36.6171], 银川: [106.2309, 38.4872], 乌鲁木齐: [87.6168, 43.8256],
  伊犁: [81.3241, 43.9169], 喀什: [75.9898, 39.4677], 阿勒泰: [88.1413, 47.8449], 香港: [114.1694, 22.3193],
  澳门: [113.5439, 22.1987],
});

const KNOWN_CITIES = Object.keys(CITY_COORDS).sort((a, b) => b.length - a.length);

export const normalizeCityName = value => String(value || '')
  .trim()
  .replace(/(?:市|地区|自治州|特别行政区)$/, '');

const round1 = n => Math.round(n * 10) / 10;
const roundHalf = n => Math.round(n * 2) / 2;

function formatClock(minute) {
  const m = Math.max(0, Math.min(1439, Math.round(minute)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function parseClockMinute(value) {
  const m = /(?:^|\D)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/.exec(String(value || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function haversineKm(a, b) {
  if (!a || !b || !Number.isFinite(a[0]) || !Number.isFinite(a[1]) || !Number.isFinite(b[0]) || !Number.isFinite(b[1])) {
    return null;
  }
  const toRad = deg => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function hasSpecialCompanionOrAltitudeFactor({ brief, travelerProfile, userText = '' } = {}) {
  const parts = [
    brief?.companions,
    brief?.style,
    userText,
    ...(Array.isArray(travelerProfile?.entries)
      ? travelerProfile.entries
        .filter(e => /^(?:companions|trip\.(?:style|companions))/.test(String(e?.key || '')))
        .map(e => `${e.value || ''} ${e.quote || ''}`)
      : []),
  ].filter(Boolean).join(' ');
  return /父母|爸妈|爹妈|长辈|老人|老年|爷爷|奶奶|外公|外婆|小孩|孩子|儿童|宝宝|带娃|亲子|幼儿|怕高反|高原反应|高反/.test(parts);
}

function parseExplicitDailyHoursCap(userText = '') {
  const m = String(userText || '').match(/每(?:天|日)[^，,。！？；;\n]{0,10}?(?:最多|不超过|至多|控制在|只(?:玩|逛|排))\s*([0-9一二两三四五六七八九十]+(?:\.\d+)?)\s*(?:个)?小时/);
  if (!m) return null;
  const val = /^\d+(?:\.\d+)?$/.test(m[1]) ? Number(m[1]) : parseZhInt(m[1]);
  return Number.isFinite(val) && val > 0 && val <= 14 ? round1(val) : null;
}

function extractWakePreference({ travelerProfile, userText = '' } = {}) {
  const recent = String(userText || '');
  if (/这次(?:想|可以|能)?早起|早起也没事|早点出门也没关系/.test(recent)) return null;

  const profileEntries = Array.isArray(travelerProfile?.entries) ? travelerProfile.entries : [];
  const wakeEntries = profileEntries.filter(e =>
    e?.category === 'schedule' || /wake|morning|start_time/.test(String(e?.key || '')),
  );
  const combined = [recent, ...wakeEntries.map(e => `${e.value || ''} ${e.quote || ''}`)].join('\n');

  const halfMatch = combined.match(/([0-9一二两三四五六七八九十]{1,2})\s*点半\s*(?:以后|之后|后)?(?:再)?(?:出门|出发|起|动身)/);
  if (halfMatch) {
    const h = parseZhInt(halfMatch[1]);
    if (h && h >= 7 && h <= 13) {
      const min = h * 60 + 30;
      return { earliestLeaveMinute: min, earliestLeaveClock: formatClock(min), reason: `${h}点半以后出门` };
    }
  }
  const hourMatch = combined.match(/([0-9一二两三四五六七八九十]{1,2})(?:[:：]([0-5]\d))?\s*(?:点|时)?\s*(?:以后|之后|后)(?:再)?(?:出门|出发|动身)/);
  if (hourMatch) {
    const h = parseZhInt(hourMatch[1]);
    const mm = hourMatch[2] ? Number(hourMatch[2]) : 0;
    if (h && h >= 7 && h <= 13) {
      const min = h * 60 + mm;
      return { earliestLeaveMinute: min, earliestLeaveClock: formatClock(min), reason: `${formatClock(min)}以后出门` };
    }
  }
  if (/不爱早起|早上(?:也|又)?起不来|不想早起|不想赶早|别太早(?:起|出门)|睡到自然醒/.test(combined)) {
    return { earliestLeaveMinute: 600, earliestLeaveClock: '10:00', reason: '早上起不来/不爱早起（按 10:00 后出门核算）' };
  }
  return null;
}

export function computeDailyPaceCap({ intensity, brief, travelerProfile, userText = '' } = {}) {
  const explicitHours = parseExplicitDailyHoursCap(userText);
  const effectiveIntensity = PACE_BASE_HOURS[intensity || brief?.intensity] ? (intensity || brief?.intensity) : '适中';
  const baseHours = PACE_BASE_HOURS[effectiveIntensity];
  const specialFactor = hasSpecialCompanionOrAltitudeFactor({ brief, travelerProfile, userText });
  const multiplier = explicitHours != null ? 1 : specialFactor ? 0.8 : 1;
  const dailyPaceCapHours = explicitHours != null ? explicitHours : round1(baseHours * multiplier);
  return {
    intensity: effectiveIntensity,
    intensityAssumed: !PACE_BASE_HOURS[intensity || brief?.intensity],
    baseHours,
    companionMultiplier: multiplier,
    explicitCapHours: explicitHours,
    dailyPaceCapHours,
  };
}

function estimateIntercity({ origin, destination, transportOptions = [] } = {}) {
  const orig = normalizeCityName(origin);
  const dest = normalizeCityName(destination);
  if (!orig || !dest || orig === dest) {
    return { sameCity: true, mode: 'none', oneWayHours: 0, preDepartureBufferHours: 0, arrivalSettleHours: 0, estimated: false };
  }

  // Prefer live search_flight / search_train options when available this turn.
  const validOptions = (Array.isArray(transportOptions) ? transportOptions : []).filter(opt =>
    Number.isFinite(opt?.durationMinutes) && opt.durationMinutes > 0,
  );
  if (validOptions.length) {
    const sorted = [...validOptions].sort((a, b) => a.durationMinutes - b.durationMinutes);
    const chosen = sorted[Math.floor(sorted.length * 0.3)] || sorted[0];
    const mode = chosen.mode === 'flight' ? 'flight' : 'train';
    return {
      sameCity: false,
      mode,
      oneWayHours: round1(chosen.durationMinutes / 60),
      preDepartureBufferHours: mode === 'flight' ? 2.5 : 1.5,
      arrivalSettleHours: mode === 'flight' ? 1.0 : 0.75,
      estimated: false,
    };
  }

  const c1 = CITY_COORDS[orig];
  const c2 = CITY_COORDS[dest];
  const distKm = c1 && c2 ? haversineKm(c1, c2) : null;
  if (distKm == null) {
    return {
      sameCity: false,
      mode: 'train',
      oneWayHours: 3.0,
      preDepartureBufferHours: 1.5,
      arrivalSettleHours: 0.75,
      estimated: true,
      distanceKm: null,
    };
  }

  const roughRailHours = round1(0.4 + (distKm * 1.28) / 235);
  const remoteMountainPair = ['丽江', '香格里拉', '迪庆', '西双版纳', '景洪', '腾冲', '保山', '拉萨', '林芝', '敦煌', '喀什', '阿勒泰', '伊犁'].some(
    c => (orig === c || dest === c) && distKm > 550,
  );
  if (roughRailHours <= 5.0 && !remoteMountainPair) {
    return {
      sameCity: false,
      mode: 'train',
      oneWayHours: Math.max(0.8, roughRailHours),
      preDepartureBufferHours: 1.5,
      arrivalSettleHours: 0.75,
      estimated: true,
      distanceKm: Math.round(distKm),
    };
  }
  const flightHours = Math.max(1.5, roundHalf(1.1 + distKm / 780));
  return {
    sameCity: false,
    mode: 'flight',
    oneWayHours: flightHours,
    preDepartureBufferHours: 2.5,
    arrivalSettleHours: 1.0,
    estimated: true,
    distanceKm: Math.round(distKm),
  };
}

function isServiceHubPlace(name = '') {
  return /(?:游客(?:服务)?中心|换乘中心|集散中心|售票(?:处|中心)|停车场)(?:[（(][^）)]*[)）])?$/.test(String(name || '').trim());
}

function stripMacroScenicCore(name = '') {
  return String(name || '')
    .trim()
    .replace(/^[（(][^）)]*[)）]/, '')
    .replace(/[（(][^）)]*[)）]$/g, '')
    .replace(/^[\p{Script=Han}]{2,4}(?:市|州|县|区)/u, '')
    .replace(/(?:国家级风景名胜区|风景名胜区|国家森林公园|国家地质公园|国家湿地公园|国家公园|风景区|旅游区|景区|度假区)/g, '')
    .trim();
}

function isSubSpotOfProfileName(itemName = '', profileName = '') {
  if (!itemName || !profileName) return false;
  const coreItem = stripMacroScenicCore(itemName);
  const coreProfile = stripMacroScenicCore(profileName);
  return coreProfile.length >= 2 && coreItem.length >= 2 && coreItem !== coreProfile && !coreProfile.includes(coreItem);
}

export function parsePlaceDurationHours(itemOrProfile = {}) {
  const itemName = itemOrProfile?.name || '';
  if (isServiceHubPlace(itemName)) {
    const mins = Number(itemOrProfile?.timing?.durationMinutes);
    const hubHours = Number.isFinite(mins) && mins >= 15 && mins <= 90 ? round1(mins / 60) : 0.5;
    return { hours: hubHours, minHours: 0.5, maxHours: 1, estimated: true, source: 'service_hub' };
  }

  const visit = itemOrProfile?.planning?.visit || itemOrProfile?.visitHours;
  if (visit && Number.isFinite(visit.typicalHours) && visit.typicalHours > 0) {
    return {
      hours: round1(visit.typicalHours),
      minHours: round1(Number.isFinite(visit.minHours) ? visit.minHours : visit.typicalHours),
      maxHours: round1(Number.isFinite(visit.maxHours) ? visit.maxHours : visit.typicalHours),
      estimated: false,
      source: 'planning_visit',
    };
  }

  let suggestedText = itemOrProfile?.static?.suggestedDuration?.value || itemOrProfile?.profile?.static?.suggestedDuration?.value || '';
  if (!suggestedText && Array.isArray(itemOrProfile?.evidence?.facts)) {
    const hit = itemOrProfile.evidence.facts.find(f => f?.text?.includes(' · 建议停留（'));
    if (hit) {
      const factPrefix = hit.text.split(' · ')[0]?.trim() || '';
      if (!isSubSpotOfProfileName(itemName, factPrefix)) {
        suggestedText = hit.text.replace(/^[^：:]+[：:]\s*/, '').trim();
      }
    }
  }
  if (!suggestedText && Array.isArray(itemOrProfile?.facts)) {
    const hit = itemOrProfile.facts.find(f => f?.field === 'suggestedDuration' || f?.label === '建议停留');
    if (hit) suggestedText = hit.text || hit.excerpt || '';
  }

  const firstClause = String(suggestedText || '').split(/[；;。\n]/)[0].trim();
  if (firstClause && firstClause !== '未知') {
    const hourRange = firstClause.match(/(\d+(?:\.\d+)?)\s*[—–\-~至到]\s*(\d+(?:\.\d+)?)\s*(?:个)?小时/);
    if (hourRange) {
      const a = Number(hourRange[1]), b = Number(hourRange[2]);
      return { hours: round1((a + b) / 2), minHours: round1(Math.min(a, b)), maxHours: round1(Math.max(a, b)), estimated: false, source: 'suggested_duration' };
    }
    const minRange = firstClause.match(/(\d+(?:\.\d+)?)\s*[—–\-~至到]\s*(\d+(?:\.\d+)?)\s*分钟/);
    if (minRange) {
      const a = Number(minRange[1]) / 60, b = Number(minRange[2]) / 60;
      return { hours: Math.max(0.5, round1((a + b) / 2)), minHours: Math.max(0.5, round1(Math.min(a, b))), maxHours: round1(Math.max(a, b)), estimated: false, source: 'suggested_duration' };
    }
    const singleHour = firstClause.match(/(\d+(?:\.\d+)?)\s*(?:个)?小时/);
    if (singleHour) {
      const h = Number(singleHour[1]);
      return { hours: round1(h), minHours: round1(h), maxHours: round1(h), estimated: false, source: 'suggested_duration' };
    }
    if (/半日|半天/.test(firstClause)) {
      return { hours: 3, minHours: 2.5, maxHours: 4, estimated: true, source: 'suggested_half_day' };
    }
    if (/(?:留|预留|安排|预算)\s*[一1]\s*[日天]|整[日天]|全天/.test(firstClause)) {
      return { hours: 6, minHours: 4.5, maxHours: 7, estimated: true, source: 'suggested_full_day' };
    }
  }

  return { hours: 2, minHours: 1.5, maxHours: 2.5, estimated: true, source: 'default_estimate' };
}

// Match a known city first. Matching a free run of Han characters would
// consume the whole “我从广州” or “这次从广州” as a single place name.
const cityNames = new RegExp(KNOWN_CITIES.join('|'), 'gu');
export function spokenOrigin(value) {
  const text = String(value || '');
  let found = null;
  for (const match of text.matchAll(cityNames)) {
    const city = match[0];
    const before = text.slice(Math.max(0, match.index - 22), match.index);
    const after = text.slice(match.index + city.length);
    const lead = before.match(/(?:从|我在|人在|出发地(?:换成|改成|改为|是|为|[：:])?)\s*$/u)?.[0] || '';
    const tail = after.match(/^市?\s*出发/u)?.[0] || '';
    if (!tail && !lead) continue;
    if (!tail && !lead.startsWith('出发地') && !/^市?[ \t]*(?:飞|坐|去|到|往|过去|走|动身|启程|[，,。！\n]|$)/u.test(after)) continue;
    const prefix = before.slice(0, before.length - lead.length);
    if (/(?:不|不是|不要|不想|别|不用|取消|并非|没|不再|不在|不从|改掉)\s*$/u.test(prefix)) continue;
    if (/(?:返程|回程|回来|回去|中转|第[一二两三四五六七八九十\d]+天)[^，,。\n]{0,8}$/u.test(prefix)) continue;
    if (found && !tail && lead.trim() === '从' && !/(?:改|换|这次|这趟|我)\s*$/u.test(prefix)) continue;
    found = { city, quote: lead + city + tail };
  }
  return found;
}

// A rejected city should not become the destination when its name is
// also the user's home city, or when it occurs before the actual choice.
export function destinationText(value) {
  return String(value || '').replace(cityNames, (city, at, words) =>
    /(?:不想|不再|不要|不打算|不准备|不考虑|没打算|不|别|取消|排除)(?:去|到|在|游览?|逛)?\s*$/u.test(words.slice(0, at)) ? ' ' : city);
}

export function extractHintsFromConversation(userText = '', brief = null, selectedDestination = null) {
  const text = destinationText(userText);
  let origin = spokenOrigin(text)?.city || normalizeCityName(brief?.origin) || null;
  let destination = selectedDestination?.cityName ? normalizeCityName(selectedDestination.cityName) : null;
  let dayCount = Number.isInteger(brief?.dayCount) ? brief.dayCount : null;
  let intensity = brief?.intensity || null;

  if (!dayCount) {
    const dm = text.match(/([0-9一二两三四五六七八九十]{1,3})\s*(?:天|日)(?:\s*[0-9一二两三四五六七八九十]{1,3}\s*[晚夜])?/);
    if (dm) {
      const parsed = parseZhInt(dm[1]);
      if (parsed && parsed >= 1 && parsed <= 21) dayCount = parsed;
    }
  }
  if (!intensity) {
    if (/轻松|慢慢逛|慢游|悠闲|休闲|别太赶|不赶/.test(text)) intensity = '轻松';
    else if (/紧凑|特种兵|多逛|高强度/.test(text)) intensity = '紧凑';
    else if (/适中|正常节奏/.test(text)) intensity = '适中';
  }

  // Detect city pairs like "一天广州北京游", "广州去北京", "广州飞丽江"
  const cityHits = [];
  for (const city of KNOWN_CITIES) {
    let idx = text.indexOf(city);
    while (idx >= 0) {
      if (!cityHits.some(h => idx >= h.start && idx < h.end)) {
        cityHits.push({ city, start: idx, end: idx + city.length });
      }
      idx = text.indexOf(city, idx + city.length);
    }
  }
  cityHits.sort((a, b) => a.start - b.start);

  if (cityHits.length >= 2) {
    const first = cityHits[0].city;
    const second = cityHits.find(h => h.city !== first)?.city;
    if (!origin && !destination && second) {
      origin = first;
      destination = second;
    } else if (origin && !destination) {
      destination = cityHits.find(h => h.city !== origin)?.city || null;
    } else if (!origin && destination) {
      origin = cityHits.find(h => h.city !== destination)?.city || null;
    }
  } else if (cityHits.length === 1 && !destination && cityHits[0].city !== origin) {
    destination = cityHits[0].city;
  }
  // Same-city plans can mention the city twice ("北京出发，在北京玩 4 天").
  // A departure alone, e.g. "北京出发，有四天假", is not a destination.
  if (!destination && origin && cityHits.some(hit => hit.city === origin && (
    /(?:去|到|玩|游)\s*$/u.test(text.slice(0, hit.start)) ||
    /^市?\s*(?:(?:玩|逛|待|游)?\s*[0-9一二两三四五六七八九十]+\s*(?:天|日游)|游)/u.test(text.slice(hit.end))
  ))) destination = origin;

  return { origin, destination, dayCount, intensity };
}

// Pre-generation feasibility check (put on context.feasibility before propose_itinerary).
export function assessPreTripFeasibility({
  origin,
  destination,
  startDate = null,
  dayCount,
  intensity,
  brief = null,
  travelerProfile = null,
  userText = '',
  transportOptions = [],
  mustVisitCandidates = [],
} = {}) {
  const hints = extractHintsFromConversation(userText, brief, destination ? { cityName: destination } : null);
  const orig = normalizeCityName(origin || hints.origin);
  const dest = normalizeCityName(destination || hints.destination);
  const daysCount = Number.isInteger(dayCount) && dayCount >= 1 ? dayCount : hints.dayCount;
  const effIntensity = intensity || hints.intensity || brief?.intensity || null;

  if (!dest || !daysCount) return null;

  const pace = computeDailyPaceCap({ intensity: effIntensity, brief, travelerProfile, userText });
  const wakePreference = extractWakePreference({ travelerProfile, userText });
  const intercity = estimateIntercity({ origin: orig, destination: dest, transportOptions });

  const dayStartHour = wakePreference ? Math.max(9, wakePreference.earliestLeaveMinute / 60) : 9;
  const dayEndHour = 21;
  const rawWindowHours = Math.max(0, dayEndHour - dayStartHour); // 12h default (9:00-21:00)

  const days = [];
  for (let d = 0; d < daysCount; d++) {
    let physicalAvailableHours;
    let role = 'full';
    if (intercity.sameCity) {
      physicalAvailableHours = Math.max(0, round1(rawWindowHours - 2));
    } else if (daysCount === 1) {
      role = 'round_trip';
      // 9:00–21:00 window: outbound flight/train + arrivalSettle + return flight/train + preDepartureBuffer
      const transitTotal = intercity.oneWayHours * 2 + intercity.arrivalSettleHours + intercity.preDepartureBufferHours;
      physicalAvailableHours = Math.max(0, round1(12 - transitTotal));
    } else if (d === 0) {
      role = 'arrival';
      // Departing morning (9:00/10:00 + 1.5h pre-airport if leaving from home) or midday:
      const landAndSettle = dayStartHour + (intercity.mode === 'flight' ? 1.5 : 1.0) + intercity.oneWayHours + intercity.arrivalSettleHours;
      const remainingRaw = Math.max(0, dayEndHour - landAndSettle);
      const mealAllowance = remainingRaw >= 4 ? 1.0 : remainingRaw >= 2 ? 0.5 : 0;
      physicalAvailableHours = round1(Math.max(0, remainingRaw - mealAllowance));
    } else if (d === daysCount - 1) {
      role = 'return';
      // Latest comfortable return lands by 21:00 -> departs at 21:00 - oneWayHours -> leave last spot preDepartureBuffer earlier
      const leaveLastSpotHour = dayEndHour - intercity.oneWayHours - intercity.preDepartureBufferHours;
      const remainingRaw = Math.max(0, leaveLastSpotHour - dayStartHour);
      const mealAllowance = remainingRaw >= 5 ? 1.0 : remainingRaw >= 3 ? 0.5 : 0;
      physicalAvailableHours = round1(Math.max(0, remainingRaw - mealAllowance));
    } else {
      physicalAvailableHours = Math.max(0, round1(rawWindowHours - 2));
    }
    const capHours = round1(Math.min(physicalAvailableHours, pace.dailyPaceCapHours));
    days.push({ dayNumber: d + 1, role, physicalAvailableHours, capHours });
  }

  const totalAvailableHours = round1(days.reduce((s, d) => s + d.physicalAvailableHours, 0));
  const totalPaceCapHours = round1(days.reduce((s, d) => s + d.capHours, 0));

  // Optional user-demanded must-visit places check
  const mustVisits = (Array.isArray(mustVisitCandidates) ? mustVisitCandidates : []).map(item => {
    const dur = parsePlaceDurationHours(item);
    return { name: item.name, minHours: dur.minHours, typicalHours: dur.hours, estimated: dur.estimated };
  });
  const mustVisitTransit = mustVisits.length > 1 ? (mustVisits.length - 1) * 0.5 : 0;
  const mustVisitMinHours = round1(mustVisits.reduce((s, m) => s + m.minHours, 0) + mustVisitTransit);
  const mustVisitTypicalHours = round1(mustVisits.reduce((s, m) => s + m.typicalHours, 0) + mustVisitTransit);

  const modeLabel = intercity.mode === 'flight' ? '飞' : '坐高铁/火车去';
  const modeNoun = intercity.mode === 'flight' ? '航班' : '列车';
  const estTag = intercity.estimated ? '（估算）' : '';

  let status = 'feasible';
  let reason = '';

  if (!intercity.sameCity && totalAvailableHours <= 2) {
    status = 'infeasible';
    const bufferDesc = intercity.mode === 'flight'
      ? `去程进城约${intercity.arrivalSettleHours}小时及返程起飞前${intercity.preDepartureBufferHours}小时离场`
      : `进出站及返程开车前${intercity.preDepartureBufferHours}小时离场`;
    reason = `${orig}${modeLabel}${dest}单程约${intercity.oneWayHours}小时${estTag}，加上${bufferDesc}，${daysCount}天来回可游览时间只剩约${totalAvailableHours}小时（不超过2小时门槛），按${pace.intensity}节奏无法成行。`;
  } else if (mustVisits.length > 0 && mustVisitMinHours > totalPaceCapHours) {
    status = 'infeasible';
    reason = `点名要去的${mustVisits.map(m => m.name).join('、')}最少需要约${mustVisitMinHours}小时，超过这${daysCount}天按${pace.intensity}节奏合计可排上限${totalPaceCapHours}小时。`;
  } else if (
    (!intercity.sameCity && daysCount === 2 && intercity.oneWayHours >= 2.2 && (pace.intensity === '轻松' || pace.companionMultiplier < 1))
    || (!intercity.sameCity && totalAvailableHours <= 5.5 && daysCount >= 2 && pace.intensity === '轻松')
    || (mustVisits.length > 0 && mustVisitTypicalHours > totalPaceCapHours)
  ) {
    status = 'tight';
    reason = !intercity.sameCity && daysCount === 2
      ? `${orig}${modeLabel}${dest}单程约${intercity.oneWayHours}小时${estTag}，加上两端往返机场/车站与候乘，两天一夜光在路上就要花掉大半天，合计仅约${totalPaceCapHours}小时适合轻松慢逛，只够挑一两个轻松点位，大景点需放入备选。`
      : `按${pace.intensity}节奏每天上限${pace.dailyPaceCapHours}小时核算，${daysCount}天可游览约${totalPaceCapHours}小时，行程偏紧，次要景点需移入备选区。`;
  } else {
    reason = `按${pace.intensity}节奏每天游览上限${pace.dailyPaceCapHours}小时核算，${daysCount}天共可排约${totalPaceCapHours}小时，时间充裕可行。`;
  }

  const suggestedOptions = status === 'infeasible'
    ? [
        `改成去${dest}玩${Math.max(3, daysCount + 2)}天`,
        `节奏改成紧凑一点再看能不能排`,
        orig ? `换个${orig}周边高铁近一点的地方` : '换个距离近一点的目的地',
      ]
    : status === 'tight'
      ? [
          `多加一天改成${daysCount + 1}天更从容`,
          `就按${daysCount}天排，多的放备选`,
          orig ? `换个离${orig}更近的地方` : '换个路程更短的地方',
        ]
      : [];

  return {
    status,
    origin: orig || null,
    destination: dest,
    startDate,
    dayCount: daysCount,
    intensity: pace.intensity,
    intensityAssumed: pace.intensityAssumed,
    dailyPaceCapHours: pace.dailyPaceCapHours,
    basePaceHours: pace.baseHours,
    companionMultiplier: pace.companionMultiplier,
    explicitCapHours: pace.explicitCapHours,
    ...(wakePreference ? {
      wakePreference: {
        ...wakePreference,
        ...(intercity.sameCity ? {} : {
          recommendedEarliestReturnDeparture: formatClock(
            wakePreference.earliestLeaveMinute + (intercity.mode === 'flight' ? 150 : 90),
          ),
          note: `用户倾向${wakePreference.earliestLeaveClock}后出门，返程${modeNoun}建议选${formatClock(wakePreference.earliestLeaveMinute + (intercity.mode === 'flight' ? 150 : 90))}之后出发，若只有早班须明确提醒早起并建议改晚班；去程选上午十点后到午后起飞、傍晚前落地的班次，不要为了避开早起改选落地近午夜的晚班`,
        }),
      },
    } : {}),
    intercity,
    days,
    totalAvailableHours,
    totalPaceCapHours,
    ...(mustVisits.length ? { mustVisitPlaces: mustVisits, mustVisitMinHours, mustVisitTypicalHours } : {}),
    reason,
    ...(suggestedOptions.length ? { suggestedOptions } : {}),
  };
}

function userSpecifiedPlaceOrder(userText = '') {
  const text = String(userText || '');
  return /先(?:去|逛|到|玩)[^，,。！？；;\n]{1,16}(?:再(?:去|逛|到|玩)|然后|接着)|第一站[^。！？\n]{1,20}第二站|按(?:这个|此|下面)顺序|顺序(?:别|不要)(?:改|动)|[\p{Script=Han}]{2,10}\s*(?:→|->)\s*[\p{Script=Han}]{2,10}/u.test(text);
}

function itemCoord(item) {
  if (item?.location && Number.isFinite(item.location.lng) && Number.isFinite(item.location.lat)) {
    return [item.location.lng, item.location.lat];
  }
  if (item?.planning?.primaryEntrance && Number.isFinite(item.planning.primaryEntrance.lng) && Number.isFinite(item.planning.primaryEntrance.lat)) {
    return [item.planning.primaryEntrance.lng, item.planning.primaryEntrance.lat];
  }
  if (item?.geo && Number.isFinite(item.geo.lng) && Number.isFinite(item.geo.lat)) {
    return [item.geo.lng, item.geo.lat];
  }
  return null;
}

function permutations(arr) {
  if (arr.length <= 1) return [arr];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const tail of permutations(rest)) out.push([arr[i], ...tail]);
  }
  return out;
}

// Reorder a single day's places (2..6 stops with coordinates) to minimize loop distance from base & back.
export function orderDayPlacesByCoords(places, { startCoord = null, endCoord = null, fallbackCityCoord = null } = {}) {
  if (!Array.isArray(places) || places.length < 2 || places.length > 6) return { places, reordered: false };
  if (places.some(p => p?.timing?.locked)) return { places, reordered: false };
  const coords = places.map(itemCoord);
  if (coords.some(c => !c)) return { places, reordered: false };

  const anchorStart = startCoord || fallbackCityCoord || coords[0];
  const anchorEnd = endCoord || startCoord || fallbackCityCoord || coords[0];
  const indices = places.map((_, i) => i);
  const allPerms = permutations(indices);

  const tourCost = perm => {
    let total = 0;
    if (anchorStart) total += haversineKm(anchorStart, coords[perm[0]]) || 0;
    for (let i = 0; i < perm.length - 1; i++) {
      total += haversineKm(coords[perm[i]], coords[perm[i + 1]]) || 0;
    }
    if (anchorEnd) total += haversineKm(coords[perm.at(-1)], anchorEnd) || 0;
    return total;
  };

  const baselineCost = tourCost(indices);
  let bestPerm = indices;
  let bestCost = baselineCost;
  for (const perm of allPerms) {
    const cost = tourCost(perm);
    // Require >0.25km improvement to avoid noisy flips on symmetric 2-stop loops.
    if (cost + 0.25 < bestCost) {
      bestCost = cost;
      bestPerm = perm;
    }
  }

  const reordered = bestPerm.some((idx, pos) => idx !== pos);
  if (!reordered) return { places, reordered: false };

  // Preserve the day's original period progression across the newly ordered places.
  const originalPeriods = places.map(p => p.period).sort((a, b) => a - b);
  const nextPlaces = bestPerm.map((origIdx, pos) => {
    const cloned = structuredClone(places[origIdx]);
    cloned.period = originalPeriods[pos] ?? cloned.period;
    if (cloned.timing && !cloned.timing.locked) {
      delete cloned.timing.startMinute;
    }
    return cloned;
  });
  return { places: nextPlaces, reordered: true };
}

function isUserNamedPlace(placeName, userText = '') {
  const clean = String(placeName || '').trim().replace(/(?:风景名胜区|风景区|旅游区|景区|国家公园|博物院|博物馆)$/, '');
  if (clean.length < 2) return false;
  return String(userText || '').includes(clean) || String(userText || '').includes(placeName);
}

function normalizePlaceIdentityName(name = '') {
  return String(name || '')
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .trim();
}

export function sameScheduledPlace(a, b) {
  if (!a || !b) return false;
  if (a.placeId && b.placeId && a.placeId === b.placeId) return true;
  if (a.location?.id && b.location?.id && a.location.id === b.location.id) return true;
  const na = normalizePlaceIdentityName(a.name);
  const nb = normalizePlaceIdentityName(b.name);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ca = stripMacroScenicCore(na);
  const cb = stripMacroScenicCore(nb);
  if (ca.length >= 2 && ca === cb) return true;
  // "丽江古城夜游" / "古城散步" are the same place as "丽江古城" at another time of day.
  const [shorter, longer] = ca.length <= cb.length ? [ca, cb] : [cb, ca];
  return shorter.length >= 3 && longer.startsWith(shorter)
    && /^(?:夜游|夜景|夜逛|散步|漫步|闲逛|再逛|夜晚|晚上|白天|上午|下午|傍晚|一圈|一游)$/.test(longer.slice(shorter.length));
}

// True when `scheduled` is inside the area named by `area`: "玉龙雪山国家级风景名胜区蓝月谷"
// and "玉龙雪山新游客服务中心" are both part of "玉龙雪山", and so is "蓝月谷".
export function placeWithinArea(scheduled, area, cityName = '') {
  const inner = normalizePlaceIdentityName(scheduled?.name);
  const outer = stripMacroScenicCore(normalizePlaceIdentityName(area?.name));
  if (!inner || outer.length < 2 || sameScheduledPlace(scheduled, area)) return false;
  if (inner.includes(outer)) return true;
  const city = normalizeCityName(cityName);
  return NAMED_SPOT_DICTIONARY.some(entry =>
    (!entry.city || !city || entry.city === city)
    && [entry.canonical, ...entry.triggers].some(name => name === outer)
    && entry.matchAny.some(part => inner.includes(part))
    && entry.matchAny.length > 1);
}

function distinctPlaceGroups(places = []) {
  const groups = [];
  for (const p of places) {
    const existing = groups.find(g => sameScheduledPlace(g.representative, p));
    if (existing) existing.items.push(p);
    else groups.push({ representative: p, items: [p] });
  }
  return groups;
}

// useMinimum: count each place at its shortest sensible stay (planning minHours), for a
// day that only fits when visits are kept short.
function dayTransitAndVisitHours(places, { accessByItemId = new Map(), routeDurationsSec = new Map(), useMinimum = false } = {}) {
  const breakdown = [];
  let totalVisit = 0;
  let totalTransit = 0;
  const estimatedNotes = [];

  const hasRealSpots = places.some(p => !isServiceHubPlace(p.name));
  const seenPlaces = [];

  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    const isRepeatOnDay = seenPlaces.some(prev => sameScheduledPlace(prev, p));
    if (!isRepeatOnDay) seenPlaces.push(p);

    const dur = parsePlaceDurationHours(p);
    const stayHours = useMinimum ? Math.min(dur.hours, dur.minHours) : dur.hours;
    const effectiveVisitHours = isRepeatOnDay
      ? 0
      : dur.source === 'service_hub' && hasRealSpots ? 0 : stayHours;
    totalVisit += effectiveVisitHours;
    if (dur.estimated && effectiveVisitHours > 0) estimatedNotes.push(`${p.name}游玩约${effectiveVisitHours}小时（估算）`);

    let legHours = 0;
    let legEstimated = false;
    const access = accessByItemId.get(p.id) || p.planning?.access || null;

    if (i === 0) {
      // If a remote scenic area has explicit access drive >= 40 min from base, include its round-trip/approach impact
      if (access && Number.isFinite(access.driveMinutes) && access.driveMinutes >= 40) {
        legHours = round1((access.driveMinutes * (distinctPlaceGroups(places).length === 1 ? 2 : 1)) / 60);
      }
    } else if (sameScheduledPlace(places[i - 1], p)) {
      legHours = 0;
    } else {
      const prev = places[i - 1];
      const prevPoi = prev.location?.id;
      const currPoi = p.location?.id;
      const routeKey = prevPoi && currPoi ? `${prevPoi}->${currPoi}` : '';
      if (routeKey && routeDurationsSec.has(routeKey)) {
        legHours = round1(routeDurationsSec.get(routeKey) / 3600);
      } else {
        const c1 = itemCoord(prev), c2 = itemCoord(p);
        const km = c1 && c2 ? haversineKm(c1, c2) : null;
        if (km != null && km <= 4) {
          legHours = 0.3;
          legEstimated = true;
        } else if (access && Number.isFinite(access.driveMinutes)) {
          legHours = round1(access.driveMinutes / 60);
        } else {
          legHours = 0.5; // Default 30-min intra-city estimate
          legEstimated = true;
          estimatedNotes.push(`${prev.name}至${p.name}同城移动0.5小时（估算）`);
        }
      }
    }
    totalTransit += legHours;
    breakdown.push({
      id: p.id,
      name: p.name,
      visitHours: effectiveVisitHours,
      minVisitHours: isRepeatOnDay ? 0 : dur.minHours,
      transitHours: legHours,
      estimated: !isRepeatOnDay && (dur.estimated || legEstimated),
      ...(isRepeatOnDay ? { mergedRepeat: true } : {}),
    });
  }

  return {
    totalHours: round1(totalVisit + totalTransit),
    visitHours: round1(totalVisit),
    transitHours: round1(totalTransit),
    breakdown,
    estimatedNotes,
  };
}

// A place counts as asked for when the user named it, or used a short name that
// covers it ("雪山" for 玉龙雪山 and its parts, "古城" for 丽江古城).
function userAskedForPlace(placeName, userText = '', cityName = '') {
  if (isUserNamedPlace(placeName, userText)) return true;
  const text = String(userText || '');
  const name = String(placeName || '');
  const city = normalizeCityName(cityName);
  return NAMED_SPOT_DICTIONARY.some(entry =>
    (!entry.city || !city || entry.city === city)
    && entry.triggers.some(trigger => text.includes(trigger))
    && [entry.canonical, ...entry.matchAny].some(part => part && name.includes(part)));
}

// Picks which place groups stay on a day. Every subset is tried in the original
// order; the best one that fits wins: most asked-for places, then the most
// visiting hours, then the most places, then the earliest-listed ones.
// With more than 10 groups it falls back to keeping a prefix that fits.
function chooseDayPlaceGroups(groups, {
  explicitMaxCount = null,
  physicalHours,
  capHours,
  hasIntercity = false,
  userText = '',
  cityName = '',
  timing = {},
} = {}) {
  if (!groups.length) return [];
  const realGroups = list => list.filter(g => !isServiceHubPlace(g.representative.name));
  const fitsAt = (list, useMinimum) => {
    if (!list.length) return true;
    if (!realGroups(list).length) return false; // a transfer hub alone is not a day plan
    if (explicitMaxCount != null && list.length > explicitMaxCount) return false;
    const calc = dayTransitAndVisitHours(list.flatMap(g => g.items), { ...timing, useMinimum });
    if (calc.totalHours > physicalHours + 0.1) return false;
    // One real place on a full day may run past the pace cap while it fits the day.
    if (realGroups(list).length <= 1 && !hasIntercity) return true;
    return calc.totalHours <= capHours + 0.1;
  };
  // A set fits at the usual stay, or when every visit is kept to its shortest
  // sensible length (an evening in the old town after landing at 17:35).
  const fits = list => fitsAt(list, false) || fitsAt(list, true);
  if (fitsAt(groups, false)) return groups;

  const asked = groups.map(g => userAskedForPlace(g.representative.name, userText, cityName));
  const score = indexes => {
    const list = indexes.map(i => groups[i]);
    const calc = dayTransitAndVisitHours(list.flatMap(g => g.items), timing);
    return [
      indexes.filter(i => asked[i]).length,
      calc.visitHours,
      list.length,
      -indexes.reduce((sum, i) => sum + i, 0),
    ];
  };
  const better = (a, b) => {
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] > b[k];
    return false;
  };

  if (groups.length > 10) {
    const kept = [];
    for (const group of groups) if (fits([...kept, group])) kept.push(group);
    return kept;
  }
  let best = [], bestScore = null;
  for (let mask = 1; mask < (1 << groups.length); mask++) {
    const indexes = groups.map((_, i) => i).filter(i => mask & (1 << i));
    const list = indexes.map(i => groups[i]);
    if (!fits(list)) continue;
    const s = score(indexes);
    if (!bestScore || better(s, bestScore)) { best = list; bestScore = s; }
  }
  return best;
}

function inspectDayIntercityWindow(dayItems, dayIndex, dayCount, proposal, origin, wakePreference) {
  const dayStartMin = wakePreference ? Math.max(540, wakePreference.earliestLeaveMinute) : 540; // 09:00 or wake pref
  const dayEndMin = 1260; // 21:00
  const connections = proposal?.extras?.connections || [];

  const orig = normalizeCityName(origin);
  const destCity = normalizeCityName(proposal?.cityName || proposal?.city);
  const crossCity = Boolean(orig && destCity && orig !== destCity);

  let intercityHours = 0;
  let intercityEstimated = false;
  let windowStartMin = dayStartMin;
  let windowEndMin = dayEndMin;
  let earlyWarning = null;
  let hasIntercity = false;

  if (crossCity && dayIndex === 0) {
    const leaveCard = dayItems.find(i => i.type === 'leave' && normalizeCityName(i.cityName) === orig) || dayItems.find(i => i.type === 'leave');
    const arriveCard = dayItems.find(i => i.type === 'arrive' && i !== leaveCard);
    const conn = leaveCard && arriveCard ? connections.find(c => c.fromId === leaveCard.id && c.toId === arriveCard.id) : null;
    const mode = conn?.mode || (/机场|飞|航班/.test(`${leaveCard?.name || ''} ${arriveCard?.name || ''}`) ? 'flight' : 'train');
    const settleMin = mode === 'flight' ? 60 : 45;
    if (leaveCard || arriveCard) {
      hasIntercity = true;
      const arrMin = arriveCard?.timing?.startMinute ?? parseClockMinute(conn?.schedule?.arrival) ?? parseClockMinute(arriveCard?.time);
      const depMin = leaveCard?.timing?.startMinute ?? parseClockMinute(conn?.schedule?.departure) ?? parseClockMinute(leaveCard?.time);
      if (conn?.durationMinutes) {
        intercityHours = round1((conn.durationMinutes + settleMin) / 60);
      } else {
        const est = estimateIntercity({ origin: orig, destination: destCity });
        intercityHours = round1(est.oneWayHours + settleMin / 60);
        intercityEstimated = true;
      }
      if (arrMin != null) {
        windowStartMin = Math.max(windowStartMin, arrMin + settleMin);
      } else {
        windowStartMin = Math.min(dayEndMin, dayStartMin + Math.round((intercityHours + (mode === 'flight' ? 1.5 : 1.0)) * 60));
      }
      if (wakePreference && depMin != null) {
        const leaveHomeMin = depMin - (mode === 'flight' ? 120 : 60);
        if (leaveHomeMin < wakePreference.earliestLeaveMinute) {
          earlyWarning = {
            dayNumber: 1,
            direction: 'outbound',
            mode,
            modeLabel: mode === 'flight' ? '航班' : '列车',
            departureClock: formatClock(depMin),
            requiredLeaveClock: formatClock(Math.max(0, leaveHomeMin)),
            preferredStartClock: wakePreference.earliestLeaveClock,
            message: `第1天去程${mode === 'flight' ? '航班' : '列车'} ${formatClock(depMin)} 出发，约 ${formatClock(Math.max(0, leaveHomeMin))} 就要出门，早于偏好的 ${wakePreference.earliestLeaveClock}，若不想早起可改选午后班次`,
          };
        }
      }
    }
  }

  if (crossCity && dayIndex === dayCount - 1) {
    const endCard = dayItems.findLast(i => i.type === 'arrive' && normalizeCityName(i.cityName) === orig) || dayItems.findLast(i => i.type === 'arrive');
    const depCard = dayItems.find(i => i !== endCard && i.type === 'leave' && normalizeCityName(i.cityName) !== orig)
      || (endCard ? dayItems[dayItems.indexOf(endCard) - 1] : null);
    const conn = depCard && endCard ? connections.find(c => c.fromId === depCard.id && c.toId === endCard.id) : null;
    if (depCard && ['leave', 'arrive'].includes(depCard.type)) {
      hasIntercity = true;
      const mode = conn?.mode || (/机场|飞|航班/.test(`${depCard.name || ''} ${endCard?.name || ''} ${depCard.time || ''}`) ? 'flight' : 'train');
      const preBufferMin = mode === 'flight' ? 150 : 90; // 2.5h before flight, 1.5h before train
      // Note: depCard.timing.startMinute might be flight takeoff (from intercity.mjs) OR model's hotel-leave time ("8:30 从古城出发，10:45 起飞").
      const scheduleDepMin = parseClockMinute(conn?.schedule?.departure);
      const textTakeoffMatch = /(?:，|,|\s)([01]?\d|2[0-3])[:：]([0-5]\d)\s*(?:起飞|发车|开)/.exec(String(depCard.time || ''));
      const textTakeoffMin = textTakeoffMatch ? Number(textTakeoffMatch[1]) * 60 + Number(textTakeoffMatch[2]) : null;
      const depMin = scheduleDepMin ?? textTakeoffMin ?? depCard.timing?.startMinute ?? parseClockMinute(depCard.time);

      if (conn?.durationMinutes) {
        intercityHours = round1(intercityHours + (conn.durationMinutes + preBufferMin) / 60);
      } else {
        const est = estimateIntercity({ origin: orig, destination: destCity });
        intercityHours = round1(intercityHours + est.oneWayHours + preBufferMin / 60);
        intercityEstimated = true;
      }

      if (depMin != null) {
        const leaveLastStopMin = depMin - preBufferMin;
        windowEndMin = Math.min(windowEndMin, leaveLastStopMin);
        if (wakePreference && leaveLastStopMin < wakePreference.earliestLeaveMinute) {
          earlyWarning = {
            dayNumber: dayIndex + 1,
            direction: 'return',
            mode,
            modeLabel: mode === 'flight' ? '航班' : '列车',
            departureClock: formatClock(depMin),
            requiredLeaveClock: formatClock(Math.max(0, leaveLastStopMin)),
            preferredStartClock: wakePreference.earliestLeaveClock,
            message: `第${dayIndex + 1}天返程${mode === 'flight' ? '航班' : '列车'} ${formatClock(depMin)} 出发，最晚约 ${formatClock(Math.max(0, leaveLastStopMin))} 就得动身去${mode === 'flight' ? '机场' : '车站'}，早于偏好的 ${wakePreference.earliestLeaveClock} 出门时间，建议改选下午或傍晚的班次`,
          };
        }
      } else {
        const est = estimateIntercity({ origin: orig, destination: destCity });
        windowEndMin = Math.min(windowEndMin, dayEndMin - Math.round((est.oneWayHours + est.preDepartureBufferHours) * 60));
      }
    }
  }

  const rawAvailHours = Math.max(0, (windowEndMin - windowStartMin) / 60);
  const mealDeduct = !hasIntercity ? 2.0 : rawAvailHours >= 6 ? 1.5 : rawAvailHours >= 3.5 ? 0.5 : 0;
  const physicalAvailableHours = round1(Math.max(0, rawAvailHours - mealDeduct));

  return {
    hasIntercity,
    intercityHours,
    intercityEstimated,
    physicalAvailableHours,
    earlyWarning,
  };
}

// Post-draft per-day feasibility review + coordinate ordering.
// Mutates cloned proposal & summary and returns { proposal, creationSummary }.
export function reviewDraftFeasibility(
  proposal,
  creationSummary,
  {
    origin = null,
    brief = null,
    travelerProfile = null,
    userText = '',
    accessByItemId = new Map(),
    routeDurationsSec = new Map(),
  } = {},
) {
  const trip = structuredClone(proposal);
  const summary = structuredClone(creationSummary);
  const pace = computeDailyPaceCap({ intensity: brief?.intensity, brief, travelerProfile, userText });
  const wakePreference = extractWakePreference({ travelerProfile, userText });
  const keepUserOrder = userSpecifiedPlaceOrder(userText);
  const cityCoord = CITY_COORDS[normalizeCityName(trip.cityName || trip.city)] || null;
  const explicitMaxCount = summary?.checkedRequirements?.maxPlacesPerDay ?? null;
  const restDays = summary?.checkedRequirements?.restDays || [];

  const newlyDeferred = [];
  const reorderedDays = [];
  const earlyDepartureWarnings = [];
  const allEstimatedNotes = [];
  const dayReports = [];

  for (let day = 0; day < trip.dayCount; day++) {
    let dayItems = trip.items.filter(i => i.day === day);
    const windowInfo = inspectDayIntercityWindow(dayItems, day, trip.dayCount, trip, origin || brief?.origin, wakePreference);
    if (windowInfo.earlyWarning) earlyDepartureWarnings.push(windowInfo.earlyWarning);
    if (windowInfo.intercityEstimated) {
      allEstimatedNotes.push(`第${day + 1}天城际耗时按距离估算约${windowInfo.intercityHours}小时`);
    }

    const dayCapHours = restDays.includes(day + 1)
      ? 0
      : round1(Math.min(windowInfo.physicalAvailableHours, pace.dailyPaceCapHours));

    // Step 1: Coordinate loop ordering (when 2..6 distinct places have coords, no split repeat of same place, and user didn't pin order)
    let dayPlaces = dayItems.filter(i => i.type === 'place');
    const hasSplitSamePlace = distinctPlaceGroups(dayPlaces).length < dayPlaces.length;
    if (!keepUserOrder && !hasSplitSamePlace && dayPlaces.length >= 2 && dayPlaces.length <= 6) {
      const startHub = dayItems.find(i => i.type === 'arrive' && itemCoord(i)) || dayItems.find(i => i.type === 'rest' && itemCoord(i));
      const endHub = dayItems.findLast(i => i.type === 'leave' && itemCoord(i)) || dayItems.findLast(i => i.type === 'rest' && itemCoord(i));
      const ordered = orderDayPlacesByCoords(dayPlaces, {
        startCoord: itemCoord(startHub),
        endCoord: itemCoord(endHub),
        fallbackCityCoord: cityCoord,
      });
      if (ordered.reordered) {
        reorderedDays.push({
          dayNumber: day + 1,
          before: dayPlaces.map(p => p.name),
          after: ordered.places.map(p => p.name),
        });
        let cursor = 0;
        trip.items = trip.items.map(item => (item.day === day && item.type === 'place' ? ordered.places[cursor++] : item));
        trip.items.sort((a, b) => a.day - b.day || a.period - b.period);
        dayItems = trip.items.filter(i => i.day === day);
        dayPlaces = dayItems.filter(i => i.type === 'place');
      }
    }

    // Step 2: Keep the best set of places that fits the day; move the rest to the stash.
    // Every combination is tried (a day holds only a handful of places), so the result
    // does not depend on the order the model listed them in.
    const dayDeferred = [];
    const timing = { accessByItemId, routeDurationsSec };
    const fullCalc = dayTransitAndVisitHours(dayPlaces, timing);
    const keptGroups = chooseDayPlaceGroups(distinctPlaceGroups(dayPlaces), {
      explicitMaxCount,
      physicalHours: windowInfo.physicalAvailableHours,
      capHours: dayCapHours,
      hasIntercity: windowInfo.hasIntercity,
      userText,
      cityName: trip.cityName || trip.city,
      timing,
    });
    const keptIds = new Set(keptGroups.flatMap(group => group.items.map(it => it.id)));
    for (const group of distinctPlaceGroups(dayPlaces)) {
      if (group.items.some(it => keptIds.has(it.id))) continue;
      const removed = group.representative;
      const removeIds = new Set(group.items.map(it => it.id));
      const removedDur = parsePlaceDurationHours(removed);
      const reason = fullCalc.totalHours > windowInfo.physicalAvailableHours + 0.1 && windowInfo.hasIntercity
        ? `第${day + 1}天扣除城际与去机场/车站时间后仅剩约${windowInfo.physicalAvailableHours}小时，排不下${removed.name}（约${removedDur.hours}小时）`
        : `第${day + 1}天按${pace.intensity}节奏上限${dayCapHours}小时核算超支，将${removed.name}（约${removedDur.hours}小时）移入备选区`;
      trip.items = trip.items.filter(item => !removeIds.has(item.id));
      newlyDeferred.push({ item: removed, dayNumber: day + 1, reason, visitHours: removedDur.hours });
      dayDeferred.push({ name: removed.name, visitHours: removedDur.hours, reason });
    }
    dayPlaces = dayPlaces.filter(it => keptIds.has(it.id));
    const calc = dayTransitAndVisitHours(dayPlaces, timing);

    // Ensure the day is never left completely empty if all places were evicted on a non-transit day
    if (!trip.items.some(i => i.day === day)) {
      trip.items.push({
        id: `item-feas-rest-${day + 1}`,
        day,
        period: 1,
        cityName: trip.cityName,
        type: 'rest',
        activityKind: 'rest',
        routeRole: 'context',
        name: '住处周边轻松休整',
        time: '留白休息，不赶景点',
        evidence: { sources: [], facts: [] },
      });
    }

    allEstimatedNotes.push(...calc.estimatedNotes);
    dayReports.push({
      dayNumber: day + 1,
      capHours: dayCapHours,
      physicalAvailableHours: windowInfo.physicalAvailableHours,
      paceCapHours: pace.dailyPaceCapHours,
      intercityHours: windowInfo.intercityHours,
      scheduledHours: calc.totalHours,
      visitHours: calc.visitHours,
      localTransitHours: calc.transitHours,
      keptPlaces: calc.breakdown,
      deferredPlaces: dayDeferred,
      hasEstimates: windowInfo.intercityEstimated || calc.estimatedNotes.length > 0,
    });
  }

  trip.items.sort((a, b) => a.day - b.day || a.period - b.period);

  const stillScheduledOnSameDay = (dayNumber, candidateItem) =>
    trip.items.some(it => it.type === 'place' && it.day === dayNumber - 1 && sameScheduledPlace(it, candidateItem));

  const validNewlyDeferred = newlyDeferred.filter(d => !stillScheduledOnSameDay(d.dayNumber, d.item));
  const priorDeferredItems = (summary.deferredItems || []).filter(d => !stillScheduledOnSameDay(d.dayNumber, d));
  if (validNewlyDeferred.length || priorDeferredItems.length !== (summary.deferredItems || []).length) {
    const existingStash = (trip.extras?.stash || []).filter(st => !stillScheduledOnSameDay((st.day ?? 0) + 1, st));
    trip.extras = {
      ...(trip.extras || { schemaVersion: 1 }),
      schemaVersion: 1,
      stash: [...existingStash, ...validNewlyDeferred.map(d => d.item)],
    };
    summary.deferredItems = [
      ...priorDeferredItems,
      ...validNewlyDeferred.map(d => ({
        itemId: d.item.id,
        dayNumber: d.dayNumber,
        name: d.item.name,
        ...(Array.isArray(d.item.aliases) && d.item.aliases.length ? { aliases: d.item.aliases } : {}),
        reason: d.reason,
        visitHours: d.visitHours,
      })),
    ];
  }

  // Refresh per-day summary & unlocatedPlaces after evictions
  summary.days = Array.from({ length: trip.dayCount }, (_, day) => {
    const items = trip.items.filter(i => i.day === day);
    const prevDay = summary.days?.[day] || {};
    return {
      ...prevDay,
      dayNumber: day + 1,
      cities: [...new Set(items.filter(i => i.type === 'place').map(i => normalizeCityName(i.cityName)).filter(Boolean))],
      placeCount: items.filter(i => i.type === 'place').length,
    };
  });
  summary.unlocatedPlaces = trip.items
    .filter(i => i.type === 'place' && !i.location)
    .map(i => ({ itemId: i.id, name: i.name, dayNumber: i.day + 1 }));

  const omittedUserPlaces = detectOmittedUserPlaces(userText, trip, summary, pace.intensity);
  const hasTightDay = validNewlyDeferred.length > 0 || omittedUserPlaces.length > 0 || earlyDepartureWarnings.length > 0 || dayReports.some(d => d.scheduledHours > d.paceCapHours);
  summary.feasibility = {
    status: hasTightDay ? 'tight' : 'feasible',
    intensity: pace.intensity,
    dailyPaceCapHours: pace.dailyPaceCapHours,
    companionMultiplier: pace.companionMultiplier,
    ...(wakePreference ? { wakePreference } : {}),
    earlyDepartureWarnings,
    omittedUserPlaces,
    reorderedDays,
    estimatedItems: [...new Set(allEstimatedNotes)],
    days: dayReports,
  };

  return { proposal: trip, creationSummary: summary };
}

const NAMED_SPOT_DICTIONARY = [
  { city: '丽江', triggers: ['玉龙雪山', '雪山'], canonical: '玉龙雪山', matchAny: ['玉龙雪山', '冰川公园', '云杉坪', '牦牛坪', '蓝月谷', '甘海子'] },
  { city: '丽江', triggers: ['丽江古城', '大研古城', '古城'], canonical: '丽江古城', matchAny: ['丽江古城', '大研'] },
  { city: '丽江', triggers: ['束河古镇', '束河'], canonical: '束河古镇', matchAny: ['束河'] },
  { city: '丽江', triggers: ['白沙古镇', '白沙'], canonical: '白沙古镇', matchAny: ['白沙'] },
  { city: '丽江', triggers: ['蓝月谷'], canonical: '蓝月谷', matchAny: ['蓝月谷'] },
  { city: '丽江', triggers: ['云杉坪'], canonical: '云杉坪', matchAny: ['云杉坪'] },
  { city: '丽江', triggers: ['冰川公园', '大索道'], canonical: '玉龙雪山冰川公园', matchAny: ['冰川公园', '玉龙雪山'] },
  { city: '丽江', triggers: ['泸沽湖'], canonical: '泸沽湖', matchAny: ['泸沽湖'] },
  { city: '丽江', triggers: ['虎跳峡'], canonical: '虎跳峡', matchAny: ['虎跳峡'] },
  { city: '丽江', triggers: ['黑龙潭'], canonical: '黑龙潭', matchAny: ['黑龙潭'] },
  { city: '丽江', triggers: ['木府'], canonical: '木府', matchAny: ['木府'] },
  { city: '丽江', triggers: ['玉湖村', '龙女湖', '玉女湖'], canonical: '玉湖村', matchAny: ['玉湖村', '龙女湖', '玉女湖'] },
  { city: '大理', triggers: ['洱海', '生态廊道'], canonical: '洱海生态廊道', matchAny: ['洱海', '生态廊道', '才村', '龙龛', '双廊'] },
  { city: '大理', triggers: ['苍山'], canonical: '苍山', matchAny: ['苍山', '感通', '中和', '洗马潭'] },
  { city: '大理', triggers: ['喜洲'], canonical: '喜洲古镇', matchAny: ['喜洲'] },
  { city: '大理', triggers: ['双廊'], canonical: '双廊古镇', matchAny: ['双廊'] },
  { city: '大理', triggers: ['崇圣寺', '三塔'], canonical: '崇圣寺三塔', matchAny: ['崇圣寺', '三塔'] },
  { city: '昆明', triggers: ['石林'], canonical: '石林风景区', matchAny: ['石林'] },
  { city: '昆明', triggers: ['滇池', '海埂'], canonical: '滇池海埂大坝', matchAny: ['滇池', '海埂'] },
  { city: '迪庆', triggers: ['普达措'], canonical: '普达措国家公园', matchAny: ['普达措'] },
  { city: '迪庆', triggers: ['松赞林寺'], canonical: '松赞林寺', matchAny: ['松赞林寺'] },
  { city: '迪庆', triggers: ['独克宗'], canonical: '独克宗古城', matchAny: ['独克宗'] },
  { city: '西双版纳', triggers: ['植物园', '中科院植物园'], canonical: '中科院西双版纳热带植物园', matchAny: ['植物园'] },
  { city: '成都', triggers: ['熊猫基地', '看熊猫', '大熊猫'], canonical: '成都大熊猫繁育研究基地', matchAny: ['熊猫'] },
  { city: '北京', triggers: ['故宫'], canonical: '故宫博物院', matchAny: ['故宫'] },
  { city: '北京', triggers: ['长城', '八达岭', '慕田峪'], canonical: '长城', matchAny: ['长城', '八达岭', '慕田峪'] },
  { city: '北京', triggers: ['颐和园'], canonical: '颐和园', matchAny: ['颐和园'] },
];

function detectOmittedUserPlaces(userText = '', trip = {}, summary = {}, intensity = '轻松') {
  const text = String(userText || '');
  if (!text.trim()) return [];
  const city = normalizeCityName(trip?.cityName || trip?.city || '');
  const scheduledPlaces = (trip?.items || []).filter(i => i.type === 'place');
  const deferredList = summary?.deferredItems || [];
  const omitted = [];

  for (const entry of NAMED_SPOT_DICTIONARY) {
    if (entry.city && city && entry.city !== city) continue;
    let matchedTrigger = null;
    for (const trig of entry.triggers) {
      let idx = text.indexOf(trig);
      while (idx >= 0) {
        const before = text.slice(Math.max(0, idx - 10), idx);
        if (!/(?:不去|别去|不上|别上|去掉|取消|除了|不考虑|放弃|跳过)[^，,。！？\n]*$/.test(before)) {
          matchedTrigger = trig;
          break;
        }
        idx = text.indexOf(trig, idx + trig.length);
      }
      if (matchedTrigger) break;
    }
    if (!matchedTrigger) continue;

    const isScheduled = scheduledPlaces.some(p => entry.matchAny.some(m => String(p.name || '').includes(m)));
    if (isScheduled) continue;
    const isDeferred = deferredList.some(d => entry.matchAny.some(m => String(d.name || '').includes(m)));
    if (isDeferred) continue;

    omitted.push({
      name: entry.canonical,
      trigger: matchedTrigger,
      matchAny: entry.matchAny,
      reason: `你提到的${entry.canonical}往返加游玩耗时较长，这趟${trip.dayCount}天按${intensity}节奏算下来硬排会太赶，这次先没放进日程；想加上可以多加一天或调紧节奏再排`,
    });
  }
  return omitted;
}

const GENERIC_BARE_PLACE_TERMS = new Set([
  '雪山', '古城', '古镇', '老城', '老街', '景区', '公园', '植物园', '博物馆', '博物院',
  '生态廊道', '森林公园', '地质公园', '湿地公园', '风景名胜区', '风景区', '旅游区', '度假区',
]);

export function deferredPlaceNameVariants(itemOrName, extraAliases = []) {
  const rawName = typeof itemOrName === 'string' ? itemOrName : String(itemOrName?.name || '');
  const aliases = [
    ...(Array.isArray(itemOrName?.aliases) ? itemOrName.aliases : []),
    ...(Array.isArray(extraAliases) ? extraAliases : []),
  ];
  const candidates = new Set();
  const trimmed = rawName.trim();
  const noParens = trimmed.replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  if (trimmed.length >= 2) candidates.add(trimmed);
  if (noParens.length >= 2) candidates.add(noParens);

  const add = v => {
    const s = String(v || '').trim();
    if (s.length < 2) return;
    if (GENERIC_BARE_PLACE_TERMS.has(s)) return;
    if (CITY_COORDS[normalizeCityName(s)]) return;
    candidates.add(s);
  };

  // Strip leading "<ZoneName>(国家级风景名胜区|风景名胜区|风景区|景区|国家公园)" prefix when followed by a sub-spot
  const strippedZonePrefix = noParens.replace(
    /^[\p{Script=Han}]{2,10}?(?:国家级风景名胜区|风景名胜区|国家森林公园|国家地质公园|国家湿地公园|国家公园|风景区|旅游区|景区|度假区)[·・\-\s]*/u,
    '',
  ).trim();
  add(strippedZonePrefix);

  // Strip known macro scenic area prefixes (e.g. "玉龙雪山蓝月谷" -> "蓝月谷")
  const strippedKnownParent = noParens.replace(
    /^(?:丽江市?|大理州?|昆明市?|迪庆州?|西双版纳州?)?(?:玉龙雪山|苍山|洱海|普达措|石林|泸沽湖|虎跳峡|西双版纳热带植物园|中科院植物园)[·・\-\s]*/u,
    '',
  ).trim();
  add(strippedKnownParent);

  const parts = noParens.split(/[·・\-—\s]+/).map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) add(parts.at(-1));

  const core = stripMacroScenicCore(noParens);
  add(core);

  for (const base of [noParens, strippedZonePrefix, core]) {
    if (!base) continue;
    const shortCore = base.replace(/(?:古镇|古城|公园|博物院|博物馆|风景区|景区)$/, '').trim();
    add(shortCore);
  }

  for (const alias of aliases) add(alias);
  return [...candidates];
}

export function alreadyMentionsDeferred(replyText, itemOrName, extraAliases = []) {
  const text = String(replyText || '');
  if (!text) return false;
  const variants = deferredPlaceNameVariants(itemOrName, extraAliases);
  if (!variants.length) return false;
  const deferredWords = /备选|备用|候补|可选|移出|移入|放到|挪到|移到|先不排|没排|留给下次|机动加|临时加/;
  const clauses = text.split(/[。！？!?\n；;]+/);
  return clauses.some(clause => deferredWords.test(clause) && variants.some(v => clause.includes(v)));
}
