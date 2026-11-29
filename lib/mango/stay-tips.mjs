// Staycation 第二轮的行前备忘：高端酒店里不主动问就不会有的事（纪念日布置、退房后用泳池、换枕头……）。
// 这些不是这家酒店写明的权益，只能说成「可以问一句」；按这趟的场合挑 2–3 条，再给一段能直接发给酒店的话。
import asks from '../../data/stay-tips/hotel-asks.json' with { type: 'json' };

const ORDER = ['anniversary', 'kids', 'late', 'early', 'resort', 'sleep'];
const MAX_TIPS = 3;

const SIGNALS = {
  anniversary: /纪念日|生日|蜜月|求婚|结婚|周年|情人节|七夕/,
  kids: /带娃|孩子|小孩|宝宝|儿童|亲子|婴儿|娃/,
  late: /高铁|动车|航班|飞机|赶车|赶飞机|退房后|下午走|晚上走/,
  early: /早班|一早到|上午到|早到|中午前到/,
  resort: /度假|温泉|泡汤|山居|庄园|resort/i,
  sleep: /睡|失眠|补觉|回血|放空|歇着|躺平/,
};

/** 这趟碰上了哪些场合：看用户原话、同行人、酒店名和定位；有城际车次就算「退房后要赶车」。 */
export function stayOccasions({ text = '', companions = '', hotel = null, intercity = false } = {}) {
  const said = `${text} ${companions}`;
  const hotelWords = `${hotel?.name || ''} ${hotel?.category || hotel?.star || ''} ${hotel?.slot || ''}`;
  return ORDER.filter(key => {
    if (key === 'late' && intercity) return true;
    if (key === 'resort') return SIGNALS.resort.test(said) || SIGNALS.resort.test(hotelWords) || /馆内玩乐/.test(hotelWords);
    if (key === 'sleep') return SIGNALS.sleep.test(said) || /睡眠/.test(hotelWords);
    return SIGNALS[key].test(said);
  });
}

/** 按场合挑：先每个场合最多两条，再用通用的补到 3 条。 */
export function pickStayTips(occasions = []) {
  const picked = [];
  for (const key of ORDER.filter(item => occasions.includes(item))) {
    for (const ask of asks.filter(item => item.when === key).slice(0, 2)) if (picked.length < MAX_TIPS) picked.push(ask);
  }
  for (const ask of asks.filter(item => item.when === 'any')) if (picked.length < MAX_TIPS) picked.push(ask);
  return picked.map(({ id, text }) => ({ id, text }));
}

const md = iso => { const [, m, d] = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})/) || []; return m ? `${Number(m)}月${Number(d)}日` : ''; };

/** 能直接复制发给酒店的一段话；只有纪念日、带娃、早到、退房后赶车这几种才值得提前说，其余返回 null。 */
export function stayMessage({ hotel = '', checkIn = '', nights = 1, occasions = [], text = '' } = {}) {
  const parts = [];
  if (occasions.includes('anniversary')) {
    const label = text.match(/结婚纪念日|生日|蜜月|求婚|纪念日/)?.[0] || '纪念日';
    parts.push(label === '求婚' ? '这次打算求婚，想问问能不能帮忙简单布置一下房间' : `这次是${label === '蜜月' ? '蜜月旅行' : label}，想问问能不能帮忙简单布置一下房间或准备一张卡片`);
  }
  if (occasions.includes('kids')) parts.push(`这次带孩子一起住，想麻烦提前准备儿童拖鞋和洗漱用品${/宝宝|婴儿/.test(text) ? '，如果有婴儿床也想要一张' : ''}`);
  if (occasions.includes('early')) parts.push('我们大概上午就到，想先寄存行李，房间好了再入住');
  if (occasions.includes('late')) parts.push('退房后还要赶车，想问问退房后能不能寄存行李、用一下泳池或淋浴间');
  if (!parts.length) return null;
  const when = md(checkIn);
  return `您好，我预订了${when ? `${when}入住` : ''}${hotel ? `${hotel}` : '贵酒店'}，住${Math.max(1, Number(nights) || 1)}晚。${parts.join('；')}。如果不方便也没关系，谢谢！`;
}

/** 给讲述看的那几行。 */
export function stayTipLines({ tips = [], message = null } = {}) {
  if (!tips.length && !message) return [];
  return [
    ...(tips.length ? [`行前备忘（高端酒店常见、但不是这家写明的，只能说成“可以问一句”，挑着说、别照抄）：${tips.map(tip => tip.text).join('；')}`] : []),
    ...(message ? [`可以直接发给酒店的话（原样放在回复末尾，单独一段）：${message}`] : []),
  ];
}

/** 一步到位：场合 → 备忘 → 发给酒店的话。 */
export function stayTips({ text = '', companions = '', hotel = null, checkIn = '', nights = 1, intercity = false } = {}) {
  const occasions = stayOccasions({ text, companions, hotel, intercity });
  return { occasions, tips: pickStayTips(occasions), message: stayMessage({ hotel: hotel?.name || '', checkIn, nights, occasions, text }) };
}
