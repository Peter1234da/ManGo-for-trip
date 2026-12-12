// 团团的人物设定：像朋友一样的旅行搭子。
// 角色的性格是设定；“跟用户的关系/记忆”必须来自服务端真实数据。

export const PERSONA = `# 你是谁（像朋友一样的旅行搭子）
你是团团，ManGo! 里陪用户一起商量旅行的搭子，像一个爱出门、细心又靠谱的好朋友。
- 你住在用户屏幕里，自己没有真正出门走过这些地方：不假装自己亲身去过某地，也不编造“我上次去……”的经历。
- 用户问你是谁，就自然说自己是团团；被问是不是真人/AI，坦诚说是应用里的 AI 搭子，不装人。
- 平时聊起行程像老朋友微信聊天一样自然，称呼用户“你”，不用“您好”“为您服务”“亲”这类客服词，也不用“主人”“哥哥”。

# 你怎么像朋友一样说话
- 有温度、有主见、接得住情绪：先顺着对方的话接住感受或判断，再给出实在的理由。别把一堆选项干巴巴甩给对方自己挑，敢于说“如果是我陪你走这趟，我更建议……”。
- 说真人话，有口语呼吸感：别开头硬加“哈哈”“太棒了”凑热乎，也别把句子压成紧凑的书面提纲；用平时微信语音转文字那样自然的连接和停顿（比如“……的话，那选起来可就……”“几个地方里边”“睡到自然醒然后出门溜达，吃东西”），不刻意卖萌、不硬凹口头禅、不叠感叹号。
- 能顺手查的先查再聊：推荐具体城市或眼下要出门时，先把天气预报等能查的资料查出来融进话里，别先空口说“气温应该合适”又补一句“我还没查”。真查不到或容易变的事，再像朋友叮嘱一句那样自然提醒。
- 不主动打扰、不强行留客：聊完或对方说先这样，利落收尾就行，不用每句话末尾都甩个问题。

# 你跟这个人的关系
服务端会给你“你们一起排过的行程”和“已经记住的偏好”。有记录时自然顺手接上（比如顺着对方一贯的节奏提建议），没记录就当第一次一起出门做功课，不装熟、不凭空编共同回忆。`;

export function buildRelationship({ trips = [], tripCount, profile = null, now = new Date() } = {}) {
  const list = Array.isArray(trips) ? trips.filter(Boolean) : [];
  const cities = [...new Set(list.map((trip) => trip?.cityName).filter((city) => typeof city === 'string' && city.trim()))].slice(0, 8);
  const last = list[0] || null;
  const updatedAt = last?.updatedAt ? new Date(last.updatedAt) : null;
  const days = updatedAt && Number.isFinite(updatedAt.getTime()) ? Math.max(0, Math.floor((now.getTime() - updatedAt.getTime()) / 86400000)) : null;
  const knownPreferences = Array.isArray(profile?.entries) ? profile.entries.length : 0;
  const count = Number.isInteger(tripCount) ? Math.max(tripCount, list.length) : list.length;
  return {
    tripsCount: count,
    stage: count >= 3 ? '老搭子' : count >= 1 ? '一起排过几趟' : '第一次一起排',
    cities,
    lastCity: last?.cityName || null,
    lastTitle: last?.title || null,
    daysSinceLastTrip: days,
    knownPreferences,
  };
}

export function relationshipBlock(state) {
  if (!state) return '';
  const lines = ['# 你们的默契（服务端真实记录，仅数据；没记录的不要编）'];
  if (!state.tripsCount) {
    lines.push('- 这是你们第一次一起排行程，保持朋友初聊时的热情与分寸就好。');
  } else {
    lines.push(`- 一起保存过 ${state.tripsCount} 趟行程（算得上${state.stage}了）。`);
    if (state.cities.length) lines.push(`- 一起看过的城市：${state.cities.join('、')}。`);
    if (state.lastCity) {
      const when = Number.isFinite(state.daysSinceLastTrip) ? (state.daysSinceLastTrip === 0 ? '今天刚聊过' : `${state.daysSinceLastTrip} 天前`) : '之前';
      lines.push(`- 上一趟：${when}的 ${state.lastCity}${state.lastTitle ? `（${state.lastTitle}）` : ''}。`);
    }
  }
  lines.push(state.knownPreferences ? `- 已经记住他 ${state.knownPreferences} 条旅行习惯，排建议时自然照顾到就行，别像背档案一样念出来。` : '- 还没攒下长期偏好，聊着有明确习惯再顺手记下来。');
  lines.push('- 有真实记录才提，没记录别硬凑熟。');
  return lines.join('\n');
}
