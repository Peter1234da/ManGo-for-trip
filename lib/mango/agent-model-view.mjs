// The model proposes a patch. Only server-side code mutates the full document,
// so pictures, original source pages and unselected cards need not round-trip.
const compactFact = ({ kind, text, sourceIds, validFrom, validUntil, subject }) =>
  ({ kind, text, sourceIds, validFrom, validUntil, subject });

function evidenceView(evidence) {
  if (!evidence?.facts?.length && !evidence?.sources?.length) return undefined;
  const facts = (evidence.facts || []).slice(0, 8).map(compactFact);
  const ids = new Set(facts.flatMap(fact => fact.sourceIds || []));
  const sources = (evidence.sources || []).filter(source => !ids.size || ids.has(source.id)).slice(0, 8)
    .map(({ id, title, excerpt, queriedAt }) => ({ id, title, excerpt: excerpt?.slice(0, 260), queriedAt }));
  return { facts, sources };
}

function tripView(trip, scope, detail) {
  if (!trip) return null;
  const { title, city, cityName, dayCount, startDate } = trip;
  const selected = new Set(scope.itemIds), days = new Set(scope.days);
  const items = trip.items.map(item => {
    const { day, name, period, type, id, timing, time, location } = item;
    const core = { dayNumber: day + 1, period, name, type, cityName: item.cityName };
    if (selected.size ? !selected.has(id) : days.size && !days.has(day)) return core;
    return { ...core, id, time, timing, ...(location ? { location: { id: location.id, name: location.name, city: location.city } } : {}),
      ...(detail ? { evidence: evidenceView(item.evidence) } : {}) };
  });
  return { title, city, cityName, dayCount, startDate, items, ...(detail ? { evidence: evidenceView(trip.evidence) } : {}) };
}

export function chatState(context, scope, input) {
  const detail = /来源|原文|依据|凭什么|为什么|证据|上次查|刚才查|之前查|先前|你说的|当时|怎么知道/.test(input);
  const compare = /原来|原版|保存的|上一版|之前的|相比|对比|区别|改了什么|改动/.test(input);
  const { trip, draft, travelerProfile, recentEvidence, candidateCards, ...state } = context;
  // relationshipBlock is already sent separately.
  delete state.relationship;
  const route = /交通|路线|车次|航班|路程|坐车|开车|打车|步行|走路|多远|怎么去|怎么走|到达|赶得上|挪|改|换|移动|调整/.test(input);
  if (!route && !compare) delete state.connections;
  if (!route && !/时间|早|晚|几点|冲突|顺序|时长|赶|休息|节奏|轻松|排/.test(input)) delete state.scheduleChecks;
  if (!trip && !draft) {
    delete state.connections;
    delete state.editScope;
  }
  return {
    ...state,
    travelerProfile: { entries: travelerProfile.entries.map(({ key, value, category }) => ({ key, value, category })) },
    candidateCards: candidateCards.map(({ title, cityName, label, evidence }) => ({ title, cityName, label, ...(detail ? { evidence: evidenceView(evidence) } : {}) })),
    recentEvidence: recentEvidence.slice(detail || /价格|票|预约|营业|开放|核实|天气|高反/.test(input) ? -4 : -1).map(evidenceView).filter(Boolean),
    trip: draft && !compare ? null : tripView(trip, scope, detail),
    draft: tripView(draft, scope, detail),
  };
}

// Keep all user constraints, images, and recent replies. Old generated day
// blocks are superseded by the current structured draft, including its IDs.
export function chatHistory(history, activeTrip) {
  if (!activeTrip) return history;
  return history.map((message, i) => {
    if (message.role !== 'assistant' || typeof message.content !== 'string' || message.content.length < 800 || i >= history.length - 2) return message;
    if (!/^第[一二两三四五六七八九十\d]+天/m.test(message.content)) return message;
    return { ...message, content: message.content.slice(0, 240) + '\n（旧日程省略，以当前卡片为准。）\n' + message.content.slice(-160) };
  });
}

const edit = /改|换|挪|调整|删除|去掉|删掉|加上|插入|新增|安排|多留|多待|缩短|延长|移到|移除|提前|推迟|取消|不要|保留|补|腾出|调到|放到|少一天|多一天/;
const dynamic = /票|营业|开门|关门|闭馆|开放|预约|预订|封路|关闭|施工|限行|管制|节假|公告|实时|最新|入园|入场|周一|周二|几点|演出|演唱会|索道|停车|高反|风险|政策|签证|入境|天气|预报|穿什么|带伞|下雨|气温|防晒|冬天|夏天|秋天|春天|春节|国庆|寒假|暑假/;
const transit = /航班|飞[机往到去]|[\u4e00-\u9fa5]{2}飞[\u4e00-\u9fa5]{2}|这趟车|这班|乘机|机票|高铁|动车|火车|车次|车票|铁路|返程|大交通|怎么去|机场|出发|回程|查询班次|班车/;
const general = /(?:准备什么|带点什么|带些什么|带什么东西|行李怎么收拾|有什么建议|有哪些建议|需要注意什么|注意些什么)[呀啊呢吗嘛？?。！!]*$/u;

export function chatNeeds(input, context, history) {
  const active = Boolean(context.trip || context.draft);
  // A generated itinerary mentions trains, tickets and weather routinely.
  // It supplies context for "这班还有吗", not edit or research intent.
  const shortFollowUp = history.length && /^(?:那|这个|这[些班趟家]|刚才|前面|它|还有|另外|帮我查|你说的|可以吗|有吗|接着|再查|票呢|多少|多少钱|好[的呀啊]?[,，。？！!？]?$)/.test(input);
  const userContext = shortFollowUp ? history.filter(message => message.role === 'user' && typeof message.content === 'string')
    .slice(-2).map(message => message.content.slice(-240)).join('\n') : '';
  const subject = shortFollowUp ? history.findLast(message => message.role === 'assistant')?.content : '';
  const related = [userContext, input].filter(Boolean).join('\n');
  const needsExecution = context.hasImages || Boolean(context.intent) || dynamic.test(related) ||
    Boolean(shortFollowUp && typeof subject === 'string' && dynamic.test(subject.slice(-320)));
  const localSubject = /这(?:个地方|个景点|家店|家酒店|座山|个公园)|门票|景区|开园|闭馆/.test(input);
  const needsTransit = transit.test(input) || (!localSubject && (transit.test(userContext) ||
    Boolean(shortFollowUp && typeof subject === 'string' && transit.test(subject.slice(-320)))));
  const simpleAdvice = !active && !history.length && !needsExecution && !needsTransit && input.length <= 42 && general.test(input)
    && !/\d|月底|周末|假期|下周|明天|后天|衣服|穿什么|冷|热|老人|父母|爸妈|孩子|孕|病|药|过敏|海拔|徒步|登山|雪山|出国|国外|安全|攻略|行程|记住|一直|平时|习惯/.test(input);
  const complex = context.hasImages || Boolean(context.intent) || input.length > 160 || /重新规划|重排|全程|所有天|每天|多个城市|跨城|整趟|天数改成|对比|比较|详细分析|预算分配|多地|联程/.test(input);
  const question = /[?？]|吗[呀啊呢嘛。]*$|为什么|几点|怎么样|怎么走|能不能|有哪些|多少|要不要|需不需要/.test(input);
  const change = active && (edit.test(input) || /再来|加一|删一/.test(input) || complex || !question);
  const factual = !complex && !change && !needsTransit &&
    /预约|开放时间|要走多少|步行|走路|门票|闭馆|开门|几点|索道|天气|穿什么|带伞|下雨|气温|停车|高反|海拔/.test(input) &&
    !/推荐|挑|对比|哪里好|哪几个|照片|卡片|顺便|备选/.test(input);
  return { simpleAdvice, needsTransit, needsExecution, change, complex, factual };
}

export function chatTools(tools, allowed, needs, compactClaims) {
  return tools.filter(({ function: { name } }) => {
    if (!allowed.has(name)) return false;
    if (needs.simpleAdvice) return name === 'reply_to_user';
    if (needs.factual && ['search_card_library','search_material_library'].includes(name)) return false;
    if (name === 'propose_changes') return needs.change;
    if (name === 'search_train' || name === 'search_flight') return needs.needsTransit || needs.complex;
    return true;
  }).map(tool => {
    const fn = tool.function;
    if (!['reply_to_user', 'propose_changes'].includes(fn.name)) return tool;
    const properties = { ...fn.parameters.properties };
    if (!needs.needsExecution) properties.claims = compactClaims;
    if (needs.simpleAdvice || needs.factual) {
      delete properties.askLocation;
      delete properties.cards;
    } else if (fn.name === 'propose_changes') {
      delete properties.cards;
      delete properties.askLocation;
      if (!needs.needsExecution) {
        const operations = structuredClone(properties.operations);
        operations.items.properties.item.properties.claims = compactClaims;
        properties.operations = operations;
      }
    } else {
      const cards = structuredClone(properties.cards);
      cards.items.properties.claims = compactClaims;
      properties.cards = cards;
    }
    return { ...tool, function: { ...fn, parameters: { ...fn.parameters, properties } } };
  });
}
