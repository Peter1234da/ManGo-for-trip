import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPosterPlaceTitle, planPosterPages, buildPosterPrompt, generateAiPosterPage } from '../lib/mango/poster-ai.mjs';

test('extractPosterPlaceTitle returns concise city or province name', () => {
  assert.equal(extractPosterPlaceTitle('大理', '大理慢游 · 2 天行程'), '大理');
  assert.equal(extractPosterPlaceTitle('昆明、大理、丽江', '云南大环线 8 天'), '云南');
  assert.equal(extractPosterPlaceTitle('丽江', '丽江自由行'), '丽江');
});

test('planPosterPages fits < 8 days on 1 timeline poster and splits >= 8 days into 2+ grid posters', () => {
  const makeDays = n => Array.from({ length: n }, (_, day) => ({
    day,
    label: `第 ${day + 1} 天`,
    stops: [{ periodLabel: '上午', name: `景点 ${day + 1}` }],
  }));

  const shortPlan = planPosterPages({ dayCount: 2, days: makeDays(2) });
  assert.equal(shortPlan.length, 1);
  assert.equal(shortPlan[0].layout, 'timeline');
  assert.equal(shortPlan[0].days.length, 2);

  const sevenDayPlan = planPosterPages({ dayCount: 7, days: makeDays(7) });
  assert.equal(sevenDayPlan.length, 1);
  assert.equal(sevenDayPlan[0].layout, 'timeline');

  const eightDayPlan = planPosterPages({ dayCount: 8, days: makeDays(8) });
  assert.equal(eightDayPlan.length, 2);
  assert.equal(eightDayPlan[0].layout, 'grid');
  assert.equal(eightDayPlan[0].days.length + eightDayPlan[1].days.length, 8);

  const nineDayPlan = planPosterPages({ dayCount: 9, days: makeDays(9) });
  assert.equal(nineDayPlan.length, 2);
  assert.equal(nineDayPlan[0].layout, 'grid');
  assert.equal(nineDayPlan[0].days.length + nineDayPlan[1].days.length, 9);
});

test('buildPosterPrompt enforces ManGo！ badge, no scrapbook, and mascot in grid footer', () => {
  const input = {
    title: '云南大环线 · 9 天行程',
    cityName: '昆明、大理、丽江',
    dayCount: 9,
    days: Array.from({ length: 9 }, (_, day) => ({
      day,
      label: `第 ${day + 1} 天`,
      stops: [{ periodLabel: '上午', name: `站点 ${day + 1}` }],
    })),
  };
  const [firstPage] = planPosterPages(input);
  const prompt = buildPosterPrompt(firstPage, input, true);
  assert.match(prompt, /ManGo！/);
  assert.match(prompt, /NOT a scrapbook or spiral notebook/);
  assert.match(prompt, /"云南"/);
  assert.match(prompt, /用 ManGo 规划你的下一场出发/);
  assert.match(prompt, /mascot character from the reference image standing right beside it/);
});

test('generateAiPosterPage sends 团团 as the reference image to 百炼 and returns the image as base64', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://oss.example.com/')) return new Response(new Uint8Array([102, 97, 107, 101]), { status: 200 });
    return new Response(JSON.stringify({ output: { choices: [{ message: { content: [{ type: 'image', image: 'https://oss.example.com/poster.png' }] } }] } }), { status: 200 });
  };
  try {
    const result = await generateAiPosterPage(
      { BAILIAN_API_KEY: 'test-key', BAILIAN_BASE_URL: 'https://token-plan.example.com/compatible-mode/v1' },
      'https://mango.local/api/poster/generate',
      {
        title: '大理慢游 · 2 天行程',
        cityName: '大理',
        dayCount: 2,
        days: [
          { day: 0, label: '第 1 天', stops: [{ periodLabel: '上午', name: '喜洲古镇' }] },
          { day: 1, label: '第 2 天', stops: [{ periodLabel: '下午', name: '双廊古镇' }] },
        ],
      },
      0,
    );
    assert.equal(calls[0].url, 'https://token-plan.example.com/api/v1/services/aigc/multimodal-generation/generation');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.model, 'qwen-image-3.0-pro');
    const [mascot, text] = body.input.messages[0].content;
    assert.ok(mascot.image.startsWith('data:image/png;base64,') && mascot.image.length > 1000);
    assert.match(text.text, /喜洲古镇/);
    assert.equal(result.imageBase64, 'ZmFrZQ==');
    assert.equal(result.layout, 'timeline');
    assert.equal(result.pageCount, 1);
    assert.equal(result.placeTitle, '大理');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('generateAiPosterPage reports only the 百炼 error code', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 'DataInspectionFailed', message: '行程：喜洲古镇' }), { status: 400 });
  try {
    await assert.rejects(
      generateAiPosterPage({ BAILIAN_API_KEY: 'k' }, '', { title: '大理', cityName: '大理', dayCount: 1, days: [{ day: 0, stops: [{ name: '喜洲古镇' }] }] }, 0),
      error => /DataInspectionFailed/.test(error.message) && !error.message.includes('喜洲'),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
