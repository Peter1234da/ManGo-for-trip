import { TripError } from './trip-document.mjs';
import { TUAN_MASCOT_BASE64 } from './mascot-ref.mjs';

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_IMAGE_MODEL = 'gpt-image-2.6-flare';
const DEFAULT_IMAGE_QUALITY = 'medium';
const KNOWN_PROVINCES = [
  '云南', '四川', '川西', '新疆', '西藏', '青海', '甘肃', '广西', '广东', '福建',
  '浙江', '江苏', '安徽', '江西', '湖南', '湖北', '贵州', '陕西', '山西', '河南',
  '河北', '山东', '辽宁', '吉林', '黑龙江', '内蒙古', '宁夏', '海南', '台湾',
  '北京', '上海', '天津', '重庆', '香港', '澳门',
  '日本', '关西', '北海道', '韩国', '泰国', '越南', '马来西亚', '新加坡', '新西兰', '瑞士', '意大利', '法国',
];

/**
 * Resolves OpenAI image generation settings from environment variables.
 * Prefers dedicated OPENAI_IMAGE_* overrides and falls back to OPENAI_*.
 */
function posterImageConfig(env) {
  const key = String(env.OPENAI_IMAGE_API_KEY || env.OPENAI_API_KEY || '').trim();
  const baseUrl = String(env.OPENAI_IMAGE_BASE_URL || env.OPENAI_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const model = String(env.OPENAI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL).trim() || DEFAULT_IMAGE_MODEL;
  const quality = String(env.OPENAI_IMAGE_QUALITY || DEFAULT_IMAGE_QUALITY).trim() || DEFAULT_IMAGE_QUALITY;
  return { key, baseUrl, model, quality };
}

export function posterAiStatus(env) {
  const { key, model } = posterImageConfig(env);
  return { configured: Boolean(key), model };
}

/**
 * Extracts a concise destination/province name for the poster hero title.
 * Example: "大理慢游 · 2 天行程" -> "大理"; "昆明、大理、丽江 8 天" -> "云南".
 */
export function extractPosterPlaceTitle(cityName, title) {
  const rawCity = String(cityName || '').trim();
  const rawTitle = String(title || '').trim();
  const combined = `${rawCity} ${rawTitle}`;

  for (const region of KNOWN_PROVINCES) {
    if (rawCity.includes(region) || rawTitle.includes(region)) return region;
  }

  const primary = rawCity
    .split(/[·・,，、/|\s]+/)
    .map(part => part.trim())
    .find(Boolean) || rawTitle;

  const cleaned = primary
    .replace(/\d+\s*天.*$/g, '')
    .replace(/(慢游|环线|大环线|自由行|深度游|亲子游|攻略|行程|旅游|之旅|游记|市|省)$/g, '')
    .trim();

  if (cleaned) return cleaned;
  return combined.trim().slice(0, 8) || '旅行';
}

function formatClock(startMinute) {
  if (!Number.isFinite(startMinute) || startMinute < 0) return '';
  const hh = String(Math.floor(startMinute / 60)).padStart(2, '0');
  const mm = String(Math.floor(startMinute % 60)).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Plans poster pagination:
 * - < 8 days: fit onto 1 clean timeline poster.
 * - >= 8 days: split into 2+ grid-card posters (up to 6 days per poster).
 */
export function planPosterPages(input) {
  const days = Array.isArray(input?.days) ? input.days : [];
  const dayCount = Math.max(days.length, Number(input?.dayCount) || 0, 1);

  if (dayCount < 8) {
    return [{ pageIndex: 0, pageCount: 1, layout: 'timeline', days }];
  }

  const pageCount = Math.max(2, Math.ceil(days.length / 6));
  const perPage = Math.ceil(days.length / pageCount);
  const pages = [];
  for (let i = 0; i < pageCount; i++) {
    const slice = days.slice(i * perPage, (i + 1) * perPage);
    if (!slice.length) continue;
    pages.push({ pageIndex: pages.length, pageCount, layout: 'grid', days: slice });
  }
  return pages.map((page, index) => ({ ...page, pageIndex: index, pageCount: pages.length }));
}

function summarizeDayForTimeline(day) {
  const stops = Array.isArray(day.stops) ? day.stops : [];
  if (!stops.length) return `【Day ${day.day + 1}】自由漫步，留一段空白慢慢走。`;
  const lines = stops.slice(0, 5).map(stop => {
    const clock = formatClock(stop.startMinute);
    const timePart = [stop.periodLabel, clock].filter(Boolean).join(' ');
    // The leg leads on to the next stop; in brackets after a name it read as how to get *to* that stop.
    const legPart = stop.legLabel ? ` → ${stop.legLabel}，去下一站` : '';
    return `  - ${timePart ? `${timePart}  ` : ''}${stop.name}${legPart}`;
  });
  return `【Day ${day.day + 1}】\n${lines.join('\n')}`;
}

function summarizeDayForGrid(day) {
  const stops = Array.isArray(day.stops) ? day.stops : [];
  const highlights = stops.slice(0, 3).map(stop => stop.name).join(' · ') || '自由漫步';
  return `- Day ${day.day + 1}：${highlights}`;
}

/**
 * Builds the image generation prompt for either short-trip timeline or long-trip grid layout.
 */
export function buildPosterPrompt(plan, input, hasMascotRef) {
  const placeTitle = extractPosterPlaceTitle(input.cityName, input.title);
  const totalDays = Math.max(Number(input.dayCount) || 0, Array.isArray(input.days) ? input.days.length : 1);
  const mascotRule = hasMascotRef
    ? 'place the exact cute rounded-square orange-yellow mascot character from the reference image (waving arm, two dark oval eyes, smile, two little legs)'
    : 'place a cute rounded-square orange-yellow mango mascot character (waving arm, two dark oval eyes, smile, two little legs)';

  const commonHeader = `Design a clean, modern vertical editorial travel poster + itinerary (9:16), NOT a scrapbook or spiral notebook (NO notebook rings, NO washi tape, NO polaroid stickers).
Color palette: warm ivory paper (#f7f4eb), mango yellow (#ffca51), deep espresso text (#2f281e), soft natural landscape accents.
Top-left pill badge: ${mascotRule} next to the crisp text "ManGo！".`;

  if (plan.layout === 'timeline') {
    const dayBlocks = plan.days.map(summarizeDayForTimeline).join('\n\n');
    return `${commonHeader}
Hero Header:
- Huge, bold, artistic Chinese title ONLY: "${placeTitle}" (do NOT add extra words like "慢游" or "攻略" to the main title).
- Around "${placeTitle}", decorate the header space with scenic watercolor illustrations of iconic landmarks and local specialties of ${placeTitle}, plus a small "${totalDays} 天行程" pill tag.

Body (Clean Poster + Itinerary card timeline, scannable at a glance):
Render clean, airy white horizontal day cards with a subtle vertical route line, crisp Chinese typography, and a small scenic watercolor vignette on the right side of each day card:
${dayBlocks}

${input.demoNotice ? `Subtle bottom note: "${input.demoNotice}"` : ''}
Strict rules: NO spiral binding, NO tape, NO diary/scrapbook aesthetic. Every Chinese character must be sharp, accurate, and typo-free.`;
  }

  const startDay = (plan.days[0]?.day ?? 0) + 1;
  const endDay = (plan.days.at(-1)?.day ?? 0) + 1;
  const gridRows = plan.days.map(summarizeDayForGrid).join('\n');
  const cols = plan.days.length <= 4 ? '2x2' : '2x3';

  return `${commonHeader}
Top-right clean pill tag: "第 ${plan.pageIndex + 1}/${plan.pageCount} 张 · Day ${startDay}–${endDay}".
Hero Header:
- Huge, bold, artistic Chinese title ONLY: "${placeTitle}" (do NOT add extra words to the main title).
- Around "${placeTitle}", decorate the header space with iconic ${placeTitle} scenic illustrations and local specialty motifs.

Body (Clean ${cols} grid of rounded travel poster cards, scannable at a glance):
Arrange ${plan.days.length} neat, equal-sized rounded white cards in a balanced ${cols} grid. Each card has a mango-yellow "Day X" header pill, a clean mini watercolor scene of that day's destination, and crisp Chinese stop names below:
${gridRows}

Bottom footer: crisp text "用 ManGo 规划你的下一场出发" accompanied by the cute ManGo mascot character from the reference image standing right beside it.
Strict rules: NO spiral binding, NO tape, NO diary/scrapbook aesthetic. Every Chinese character must be sharp, accurate, and typo-free.`;
}

function embeddedMascotBlob() {
  try {
    const binary = atob(TUAN_MASCOT_BASE64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  } catch {
    return null;
  }
}

/**
 * Generates one AI poster page via OpenAI Images API (/edits with mascot reference, or /generations fallback).
 */
export async function generateAiPosterPage(env, _requestUrl, input, requestedPageIndex = 0, signal) {
  const { key, baseUrl, model, quality } = posterImageConfig(env);
  if (!key) throw new TripError(503, 'AI 海报服务尚未配置 OPENAI_IMAGE_API_KEY。');

  const plans = planPosterPages(input);
  const index = Math.max(0, Math.min(plans.length - 1, Math.floor(Number(requestedPageIndex) || 0)));
  const plan = plans[index];
  if (!plan) throw new TripError(400, '行程内容为空，无法制作海报。');

  const mascotBlob = embeddedMascotBlob();
  const prompt = buildPosterPrompt(plan, input, Boolean(mascotBlob));

  let response;
  if (mascotBlob) {
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('size', '1024x1536');
    form.append('quality', quality);
    form.append('image[]', mascotBlob, 'mascot.png');
    response = await fetch(`${baseUrl}/images/edits`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal,
    });
  } else {
    response = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, prompt, size: '1024x1536', quality }),
      signal,
    });
  }

  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) {
    const detail = payload?.error?.message || `HTTP ${response.status}`;
    throw new TripError(502, `AI 海报生成失败：${detail}`);
  }

  const imageBase64 = payload?.data?.[0]?.b64_json;
  if (!imageBase64) throw new TripError(502, 'AI 未返回海报图片数据。');

  const dayStart = (plan.days[0]?.day ?? 0) + 1;
  const dayEnd = (plan.days.at(-1)?.day ?? 0) + 1;
  return {
    imageBase64,
    mimeType: 'image/png',
    model,
    layout: plan.layout,
    pageIndex: plan.pageIndex,
    pageCount: plan.pageCount,
    dayStart,
    dayEnd,
    placeTitle: extractPosterPlaceTitle(input.cityName, input.title),
  };
}
