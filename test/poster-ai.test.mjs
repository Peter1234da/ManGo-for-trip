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

test('generateAiPosterPage sends embedded mascot to /images/edits and returns imageBase64', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedModel = '';
  let hasMascotFile = false;
  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    assert.ok(init?.body instanceof FormData);
    capturedModel = String(init.body.get('model'));
    const file = init.body.get('image[]');
    hasMascotFile = file instanceof Blob && file.size > 1000;
    return new Response(JSON.stringify({ data: [{ b64_json: 'ZmFrZQ==' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const result = await generateAiPosterPage(
      { OPENAI_IMAGE_API_KEY: 'test-key', OPENAI_IMAGE_MODEL: 'gpt-image-2.6-flare' },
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
    assert.equal(capturedUrl, 'https://api.openai.com/v1/images/edits');
    assert.equal(capturedModel, 'gpt-image-2.6-flare');
    assert.equal(hasMascotFile, true);
    assert.equal(result.imageBase64, 'ZmFrZQ==');
    assert.equal(result.layout, 'timeline');
    assert.equal(result.pageCount, 1);
    assert.equal(result.placeTitle, '大理');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
