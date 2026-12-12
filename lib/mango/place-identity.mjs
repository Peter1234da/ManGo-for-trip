export function samePlaceCity(requested, actual) {
  const clean = value => String(value || '').normalize('NFKC').trim().replace(/市$/, '');
  const a = clean(requested), b = clean(actual);
  return Boolean(a && b) && (a === b || (a.length >= 2 && b.startsWith(a) && b.endsWith('自治州')) ||
    (b.length >= 2 && a.startsWith(b) && a.endsWith('自治州')));
}

export function catalogPlaceStem(value, city = '') {
  let name = String(value || '').normalize('NFKC').replace(/[\s·•]/g, '').toLowerCase();
  const prefix = catalogCity(city).toLowerCase();
  if (prefix && name.startsWith(prefix)) {
    const rest = name.slice(prefix.length).replace(/^(?:市|州|地区)/u, '');
    if (rest.length >= 2) name = rest;
  }
  const stripped = name.replace(/(?:国家级风景名胜区|风景名胜区|旅游风景区|旅游景区|风景区|旅游区|景区)$/u, '');
  return stripped.length >= 2 ? stripped : name;
}

function placeName(value, city) {
  let name = String(value || '').normalize('NFKC').replace(/[\s·•]/g, '').toLowerCase();
  const prefix = String(city || '').replace(/市$/, '');
  if (prefix && name.startsWith(prefix)) name = name.slice(prefix.length).replace(/^市/, '');
  return name.replace(/(?:风景名胜区|旅游风景区|风景区|景区)$/u, '');
}

export function placeNamesMatch(first, second, city, catalogNames = []) {
  const a = placeName(first, city), b = placeName(second, city);
  if (a.length < 2 || b.length < 2) return false;
  if (a === b) return true;
  // A map POI named "<所属景区><景点>" (玉龙雪山国家级风景名胜区蓝月谷) is that 景点.
  if (subPoiOf(a, b) || subPoiOf(b, a)) return true;
  const names = catalogNames.map(name => placeName(name, city));
  return names.includes(a) && names.includes(b);
}

// Only a uniquely resolved, same-city catalog record can authorize aliases.
// In particular, 公园 is not stripped from every name: a gate, parking lot or
// nearby business must never inherit the park's identity or coordinates.
export function matchPlaceCandidates(query, city, rows, catalogPlace) {
  const catalogNames = catalogPlace && samePlaceCity(city, catalogPlace.city)
    ? [catalogPlace.name, ...(catalogPlace.aliases || [])] : [];
  const queryInCatalog = catalogNames.some(name => placeNamesMatch(query, name, city));
  const names = queryInCatalog ? catalogNames : [];
  const candidates = [...new Map(rows.map(row => [row.id, row])).values()].map(place => ({
    ...place,
    matchedNames: names.length && names.some(name => placeNamesMatch(name, place.name, city)) ? names : [],
    canAutoLocate: samePlaceCity(city, place.city) && placeNamesMatch(query, place.name, city, names),
  }));
  const ambiguous = candidates.filter(place => place.canAutoLocate).length > 1;
  return candidates.map(place => ({ ...place,
    canAutoLocate: place.canAutoLocate && !ambiguous,
    ...(!place.canAutoLocate || ambiguous ? { matchNote: ambiguous && place.canAutoLocate
      ? '同城同名地点有多个候选，需要进一步确认具体地点。'
      : '名称或城市不匹配，仅供查看，不能借用其坐标。' } : {}),
  }));
}

function subPoiOf(short, long) {
  if (short.length < 3 || long.length <= short.length || !long.endsWith(short)) return false;
  return /(?:风景名胜区|旅游风景区|风景区|景区|国家公园|旅游区|度假区)$/u.test(long.slice(0, -short.length));
}

// Travellers name the county-level city; the catalog files places under the prefecture.
const catalogCityAliases = { 香格里拉: '迪庆', 德钦: '迪庆', 景洪: '西双版纳', 版纳: '西双版纳', 勐腊: '西双版纳', 勐仑: '西双版纳', 腾冲: '保山', 丘北: '文山', 普者黑: '文山', 石林: '昆明', 石林县: '昆明' };
export function catalogCity(value) {
  const city = String(value || '').normalize('NFKC').trim().replace(/市$/, '').replace(/(?:藏族|傣族|壮族苗族|白族|纳西族|彝族)?自治[州县]$/u, '');
  return catalogCityAliases[city] || city;
}

// A stop may end with an onward journey. Only flag an arrival in a different
// city at the start of the activity, not "逛完再去丽江" or "从大理来丽江".
export function mismatchedArrival(items, cities = []) {
  const names = new Set([...cities, ...items.map(item => item.cityName)].map(catalogCity).filter(city => city.length >= 2));
  for (const item of items) {
    if (!item.cityName || item.type !== 'place') continue;
    const first = String(item.time || '').split(/[。！？，；\n]/, 1)[0];
    for (const other of names) {
      if (catalogCity(item.cityName) === other || !first.includes(other)) continue;
      const at = first.lastIndexOf(other);
      const prefix = first.slice(0, at);
      if (/(?:逛完|玩完|离开|结束|之后|再去|不去|别去|不用|不必|返程|回程|明天|次日)/.test(prefix)) continue;
      if (/(?:从.{2,16}(?:坐|搭|乘|开|转|打|出发).{0,10}(?:到|赴|去|往)|^(?:上午|中午|下午|傍晚|晚上|早上)?(?:到达|抵达|落地|到|坐.{1,7}到))$/.test(prefix) &&
          /^(?:市)?(?:[，。；、\s]|$|后|先|再|的|就)/.test(first.slice(at + other.length))) {
        return '第' + (item.day + 1) + '天的' + item.name + '在' + item.cityName + '，说明却先到了' + other + '，请把跨城移动放到实际到达的城市。';
      }
    }
  }
  return '';
}
