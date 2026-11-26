const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function dayNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value.includes('十')) {
    const [tens, units] = value.split('十');
    return (tens ? digits[tens] : 1) * 10 + (units ? digits[units] : 0);
  }
  return digits[value];
}
const fail = message => { throw new TypeError(message); };
function mentionedDays(input) {
  const days = [];
  const pattern = /第([零一二两三四五六七八九十\d]+(?:\s*[、和及至到\-～~]\s*(?:第)?[零一二两三四五六七八九十\d]+)*)\s*[天日]/g;
  for (const match of input.matchAll(pattern)) {
    const values = [...match[1].matchAll(/[零一二两三四五六七八九十\d]+/g)].map(value => dayNumber(value[0]));
    const selected = /[至到\-～~]/.test(match[1]) && values.length === 2
      ? Array.from({ length: Math.max(0, Math.min(21, values[1] - values[0] + 1)) }, (_, i) => values[0] + i) : values;
    for (const day of selected) if (Number.isInteger(day) && day >= 1 && day <= 21) days.push(day - 1);
  }
  return days;
}

/** Scope comes from this user turn or a UI selection, never from model arguments. */
export function proposalScope(input, base, selection) {
  if (!base) return { allowReplace: true, days: [], itemIds: [] };
  const clauses = input.split(/[。！？；;\n]/);
  const allowReplace = clauses.some(clause => !/(?:不要|不用|不必|别|无需|不想|不能).{0,8}(?:重|推翻|全|整个|全部)/.test(clause) &&
    /(?:(?:重新|重做|重排|重规划|推翻).{0,12}(?:全程|全部|整体|整个|整趟|所有天)|(?:全程|全部行程|整体行程|整个行程|整趟行程|所有天).{0,12}(?:重新|重做|重排|重规划|推翻)|(?:新建|新做|另做|另外做|重新做).{0,5}(?:一份|一个|一趟)?(?:新)?行程)/.test(clause));
  const days = new Set(), itemIds = new Set(), protectedDays = new Set(), protectedIds = new Set();
  for (const clause of input.split(/[，,。！？；;\n]/)) {
    if (!/(?:不要|别|不必|不用|无需).{0,6}(?:改|动|调整|换|删|重排)|保持(?:原样|不变|不动)|不动|不改|照旧|原样保留/.test(clause)) continue;
    mentionedDays(clause).forEach(day => protectedDays.add(day));
    for (const item of base.items) if (item.name.length >= 2 && clause.includes(item.name)) protectedIds.add(item.id);
  }
  if (selection != null) {
    if (typeof selection !== 'object' || Array.isArray(selection)) fail('选中的修改范围无效。');
    for (const day of selection.days || []) {
      if (!Number.isInteger(day) || day < 0 || day >= base.dayCount) fail('选中的日期不在当前行程内。');
      days.add(day);
    }
    for (const id of selection.itemIds || []) {
      if (!base.items.some(item => item.id === id)) fail('选中的卡片已不存在，请重新选择。');
      itemIds.add(id);
    }
  }
  if (!allowReplace) {
    mentionedDays(input).forEach(day => days.add(day));
    // Exact named cards are useful when there is no day/selection context.
    // A named move may name only its target day, so its source stays identified by ID.
    const namedMove = /(?:移|挪|调|换|改|放).{0,4}(?:到|至)|提前到|推迟到/.test(input);
    if ((!days.size || namedMove) && !itemIds.size && /改|换|删|移|挪|调整|取消|去掉|提前|推迟/.test(input)) {
      for (const item of base.items) if (item.name.length >= 2 && input.includes(item.name)) itemIds.add(item.id);
    }
  }
  protectedDays.forEach(day => days.delete(day)); protectedIds.forEach(id => itemIds.delete(id));
  return { allowReplace: allowReplace && !selection?.days?.length && !selection?.itemIds?.length && !protectedDays.size && !protectedIds.size,
    days: [...days], itemIds: [...itemIds], protectedDays: [...protectedDays], protectedIds: [...protectedIds] };
}

export function assertProposalScope(scope, original, next, operations, tripPatch, clearTripFields = []) {
  const days = new Set(scope.days), ids = new Set(scope.itemIds);
  const protectedDays = new Set(scope.protectedDays), protectedIds = new Set(scope.protectedIds);
  if (!scope.allowReplace && !days.size && !ids.size && !next.items.some(item => original.items.some(before => before.id === item.id))) fail('本轮没有明确要求重做全程，不能删除原卡片后整份重建。请增量调整并保留无关卡片。');
  if (!days.size && !ids.size && !protectedDays.size && !protectedIds.size) return;
  if ([...Object.keys(tripPatch), ...clearTripFields].some(key => key !== 'evidence')) fail('本次只调整选中的日期或卡片，不能同时改整趟行程信息。');
  const originals = new Map(original.items.map(item => [item.id, item]));
  const current = new Map(next.items.map(item => [item.id, item]));
  const protectedItem = item => item && (protectedDays.has(item.day) || protectedIds.has(item.id));
  const permitted = item => item && !protectedItem(item) && (ids.size ? ids.has(item.id) : !days.size || days.has(item.day));
  const selectedSlots = original.items.filter(item => permitted(item));
  for (const op of operations) {
    if (op.type === 'setTransport') {
      const from = current.get(op.fromId), to = current.get(op.toId);
      if (!from || !to || protectedItem(from) || protectedItem(to) || days.size && (!days.has(from.day) || !days.has(to.day)) || ids.size && !ids.has(from.id) && !ids.has(to.id)) fail('这段交通不在本轮指定的修改范围内。');
      continue;
    }
    if (op.type === 'add') {
      if (protectedItem(op.item) || days.size && !days.has(op.item.day) || ids.size && !selectedSlots.some(item => item.day === op.item.day && item.period === op.item.period)) fail('新增卡片超出了本轮指定的日期或所选卡片所在时段。');
      continue;
    }
    const before = originals.get(op.id), after = current.get(op.id);
    // Added items may be adjusted again inside the same transaction.
    if (before && !permitted(before) || protectedItem(after) || after && days.size && !days.has(after.day)) fail('这项调整涉及本轮未指定的卡片或日期，请保留其他内容。');
  }
}
