// Staycation 的会员权益：用户说了自己是哪家集团的什么等级，就按官方页面整理好的权益表（data/loyalty）
// 对上这家酒店，只拿官方写明的条目，每条带出处；官方没写的不说，也不替用户猜等级。
import programs from '../../data/loyalty/hotel-loyalty-2026-11-29.json' with { type: 'json' };

/** 集团 → 用户口头叫法、旗下品牌（按酒店名或飞猪品牌名认）。四季、文华东方这类自有会员体系不在表里，就不讲会员权益。 */
const GROUPS = [
  { key: '万豪', id: 'marriott', program: '万豪旅享家 Marriott Bonvoy', says: /万豪|Bonvoy|Marriott/i,
    brands: /万豪|丽思卡尔顿|JW|W酒店|瑞吉|威斯汀|喜来登|艾美|万丽|万怡|福朋|雅乐轩|豪华精选|艾迪逊|宝格丽|傲途格|德尔塔|臻品之选|Marriott|Ritz|Westin|Sheraton|St\.?\s?Regis|Bvlgari/i },
  { key: '希尔顿', id: 'hilton', program: '希尔顿荣誉客会 Hilton Honors', says: /希尔顿|Hilton/i, brands: /希尔顿|康莱德|华尔道夫|嘉悦里|逸林|欢朋|惠庭|Hilton|Conrad|Waldorf/i },
  { key: '洲际', id: 'ihg', program: '洲际优悦会 IHG One Rewards', says: /洲际|IHG|优悦会/i, brands: /洲际|皇冠假日|英迪格|金普顿|丽晶|华邑|假日|逸衡|筑格|InterContinental|Crowne|Indigo|Kimpton|Regent/i },
  { key: '凯悦', id: 'hyatt', program: '凯悦天地 World of Hyatt', says: /凯悦|Hyatt/i, brands: /凯悦|柏悦|君悦|安达仕|阿丽拉|嘉轩|逸扉|Hyatt|Andaz|Alila/i },
  { key: '雅高', id: 'accor', program: '雅高心悦界 ALL Accor', says: /雅高|Accor|心悦界/i, brands: /索菲特|费尔蒙|莱佛士|美憬阁|诺富特|美居|铂尔曼|悦榕庄|Sofitel|Fairmont|Raffles|Pullman|Novotel|Banyan/i },
  { key: '香格里拉', id: 'shangrila', program: '香格里拉会 Shangri-La Circle', says: /香格里拉|香会|Shangri/i, brands: /香格里拉|嘉里|盛贸|JEN|Shangri/i },
  { key: '华住', id: 'huazhu', program: '华住会', says: /华住/, brands: /全季|汉庭|桔子|漫心|花间堂|美仑|禧玥|城际/ },
  { key: '亚朵', id: 'atour', program: '亚朵会员', says: /亚朵/, brands: /亚朵|萨和|A\.T\.\s?HOUSE/i },
];
/** 订房平台的会员不挑酒店，在飞猪订就都算。 */
const PLATFORMS = [
  { key: '飞猪', id: 'fliggy', program: '飞猪会员', says: /飞猪/, tier: /F\s?([1-6])/i },
  { key: '88VIP', id: 'vip88', program: '淘宝 88VIP', says: /88\s?VIP/i },
];

const byName = new Map(programs.map(item => [item.program, item]));
const core = name => String(name).replace(/[（(].*$/, '').replace(/^尊贵|会员$|会籍$|精英会员$|卡精英会员$|级$/g, '').replace(/卡$/, '') || name;
const SOURCE = /〔([^｜〕]+)｜[^〕]*〕/g;
const plain = text => String(text).replace(SOURCE, '').trim();
const sources = text => [...String(text).matchAll(SOURCE)].map(match => match[1]);

/** 从用户的话里认出会员等级，只记等级名，例如「我是万豪白金」→ { group: '万豪', tier: '尊贵白金卡会员' }。 */
export function readMemberships(text) {
  const said = String(text || ''), found = [];
  for (const group of GROUPS) {
    const at = said.search(group.says);
    if (at < 0) continue;
    const near = said.slice(at, at + 14);
    // 长的先认：「白金」「玫瑰金」「曜钻」不能被「金」「钻」抢走。
    const tiers = [...byName.get(group.program).tiers].sort((a, b) => core(b.name).length - core(a.name).length);
    const tier = tiers.find(item => core(item.name) && item.qualifyNights !== 0 && near.includes(core(item.name)));
    if (tier) found.push({ group: group.key, tier: tier.name, quote: near.slice(0, near.indexOf(core(tier.name)) + core(tier.name).length) });
  }
  for (const platform of PLATFORMS) {
    const at = said.search(platform.says);
    if (at < 0) continue;
    if (!platform.tier) { found.push({ group: platform.key, tier: '88VIP', quote: said.slice(at).match(platform.says)[0] }); continue; }
    const level = said.slice(at, at + 10).match(platform.tier);
    if (level) found.push({ group: platform.key, tier: `F${level[1]}`, quote: said.slice(at, at + level.index + level[0].length) });
  }
  return found;
}

const ALL = [...GROUPS, ...PLATFORMS];
/** 记进旅行档案的写法：一个集团一条，编号 loyalty.<集团>，值只是等级名，依据是用户原话。 */
export const membershipChange = member => ({ action: 'set', key: `loyalty.${ALL.find(item => item.key === member.group).id}`, category: 'loyalty', value: member.tier, quote: member.quote });
/** 从旅行档案里读回会员等级。 */
export function savedMemberships(profile) {
  const entries = Array.isArray(profile?.entries) ? profile.entries : [];
  return entries.flatMap(entry => {
    const group = ALL.find(item => entry?.key === `loyalty.${item.id}`);
    return group && typeof entry.value === 'string' ? [{ group: group.key, tier: entry.value }] : [];
  });
}

/** 合并旧的和新说的：同一家集团以新说的为准。 */
export function mergeMemberships(saved = [], said = []) {
  const keep = (Array.isArray(saved) ? saved : []).filter(item => item && typeof item.group === 'string' && typeof item.tier === 'string');
  return [...keep.filter(item => !said.some(next => next.group === item.group)), ...said.map(({ group, tier }) => ({ group, tier }))].slice(0, 10);
}

/** 这家酒店属于哪个集团（按名字和飞猪给的品牌认）；认不出就是 null。 */
export function groupForHotel(hotel) {
  const words = `${hotel?.brand || ''} ${hotel?.name || ''}`;
  return GROUPS.find(group => group.brands.test(words))?.key || null;
}

// 档案里的等级可能是「尊贵白金卡会员」，也可能被写成「万豪旅享家尊贵白金卡会员」「白金」：按名字或核心字认，长的先认。
const tierOf = (program, tier) => tier === '88VIP' ? program.tiers[0]
  : program.tiers.find(item => item.name === tier)
  || [...program.tiers].sort((a, b) => core(b.name).length - core(a.name).length).find(item => core(item.name) && item.qualifyNights !== 0 && String(tier).includes(core(item.name)));

// 写了「适用品牌有……」的条目（酒廊），这家酒店不在那几个品牌里就不算。
function brandAllows(text, hotel) {
  const listed = String(text).match(/(?:适用|开放的)[^。]*?品牌有([^。]+)/)?.[1];
  if (!listed) return true;
  const names = listed.split(/[、，,]|以及/).map(name => name.replace(/^设酒廊的/, '').replace(/[。\s]/g, '')).filter(Boolean);
  // 只看酒店名：飞猪的品牌字段常写成集团名（「万豪」），会把丽思卡尔顿误当成万豪品牌。
  return names.some(name => String(hotel?.name || '').includes(name));
}

/**
 * 这家酒店能用上的会员权益：只要用户说过的等级、只要官方写明的条目（不要定级条件，不要「官方页未写」）。
 * guaranteed=false 的条目要说成「视房态」「可以申请」，不能说成一定有。
 */
export function stayBenefits(hotel, memberships = []) {
  const group = groupForHotel(hotel);
  return memberships.flatMap(member => {
    const platform = PLATFORMS.find(item => item.key === member.group);
    if (!platform && member.group !== group) return [];
    const program = byName.get(platform ? platform.program : GROUPS.find(item => item.key === member.group)?.program);
    const tier = program && tierOf(program, member.tier);
    if (!tier) return [];
    const perks = tier.benefits.filter(item => !/定级条件|官方页未写/.test(item.text) && brandAllows(plain(item.text), hotel))
      .map(item => ({ text: plain(item.text), guaranteed: !!item.guaranteed, note: item.exceptions || '', source: sources(item.text)[0] || '' }));
    const points = platform ? [] : Object.values(program.points || {}).filter(text => text && !/官方页未写/.test(text)).map(text => ({ text: plain(text), source: sources(text)[0] || '' }));
    return perks.length || points.length ? [{ group: member.group, program: program.program, tier: member.group === '88VIP' ? '88VIP' : tier.name, perks, points }] : [];
  });
}
