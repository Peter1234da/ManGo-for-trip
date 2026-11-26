import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coreInstructions, planningInstructions, creationInstructions } from '../lib/mango/agent.mjs';

// B: 团团 opens a draft or recommendation by naming the remembered habits that shaped it.
test('planning prompt asks 团团 to open with the preferences that changed the plan', () => {
  const rule = planningInstructions.slice(planningInstructions.indexOf('# 开头点明这次用上的习惯'));
  assert.ok(rule.startsWith('# 开头点明这次用上的习惯'), 'rule section is present');
  const section = rule.split('\n# ')[0];

  assert.match(section, /propose_itinerary/);
  assert.match(section, /context\.tripPreferences/);
  assert.match(section, /context\.travelerProfile/);
  assert.match(section, /正文第一句/);
  assert.match(section, /最多两条/);
  assert.match(section, /不把档案逐条念一遍/);
  assert.match(section, /entries 是空的.*就什么都不提/);
  assert.match(section, /绝不能编/);
  assert.match(section, /根据您的档案/);
  assert.match(section, /系统显示/);
  assert.match(section, /闲聊、回答单个事实问题/);
});

test('callout rule lives in the planning prompt, not the light chat prompt', () => {
  assert.ok(!coreInstructions.includes('# 开头点明这次用上的习惯'));
});

test('new-itinerary creation message puts the habit callout before the reply outline', () => {
  const callout = '开头先按『开头点明这次用上的习惯』的规则，有真正影响安排的习惯就用一句话点出来';
  assert.ok(creationInstructions.startsWith('新行程创建：context.creationRequirements'));
  assert.ok(creationInstructions.includes(callout));
  assert.ok(creationInstructions.indexOf(callout) < creationInstructions.indexOf('1）为什么按这个节奏'));
});
