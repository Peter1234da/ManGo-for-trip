import { createTripEditor, TRANSPORT_MODES } from '../../packages/travel-kit/src/editor.mjs';

const tripFields = new Set(['title', 'dayCount', 'startDate', 'departureDate', 'date', 'evidence']);
const assert = (condition, message) => { if (!condition) throw new TypeError(message); };
const clone = value => structuredClone(value);

function insert(items, item, index) {
  const positions = items.flatMap((entry, at) => entry.day === item.day && entry.period === item.period ? [at] : []);
  assert(index === undefined || Number.isInteger(index) && index >= 0 && index <= positions.length, '插入位置超出目标时段。');
  const at = index === undefined || index === positions.length ? (positions.at(-1) ?? items.length - 1) + 1 : positions[index];
  items.splice(at, 0, item);
}

/** Apply validated edits to the original document, never to a model reconstruction. */
export function applyProposalChange(previous, change, proposal) {
  assert(change?.schemaVersion === 1 && ['create', 'patch', 'replace'].includes(change.mode), '助手未提供可核对的修改清单，请重试本次调整。');
  assert(change.mode !== 'create' || !previous, '已有行程需要增量调整或明确整体重规划。');
  assert(change.mode !== 'patch' || previous, '还没有可修改的行程。');
  const next = clone(change.mode === 'patch' ? previous : proposal);
  assert(next && Array.isArray(next.items), '助手没有返回有效行程。');
  if (previous) for (const key of ['id', 'revision']) if (Object.hasOwn(previous, key)) next[key] = previous[key];
  const transports = [];
  if (change.mode === 'patch') {
    assert(Array.isArray(change.operations) && change.operations.length <= 60, '助手修改清单格式不正确。');
    for (const key of change.clearTripFields || []) {
      assert(tripFields.has(key) && !['title', 'dayCount'].includes(key), '不支持删除这项行程信息。');
      delete next[key];
    }
    for (const [key, value] of Object.entries(change.tripPatch || {})) {
      assert(tripFields.has(key), '不支持修改这项行程信息。');
      next[key] = clone(value);
    }
    for (const operation of change.operations) {
      if (operation.type === 'setTransport') { transports.push(operation); continue; }
      if (operation.type === 'add') {
        assert(operation.item && !next.items.some(item => item.id === operation.item.id), '新增卡片编号重复。');
        insert(next.items, clone(operation.item), operation.index);
        continue;
      }
      const at = next.items.findIndex(item => item.id === operation.id);
      assert(at >= 0, '修改清单中的卡片已不存在，请重试。');
      if (operation.type === 'remove') next.items.splice(at, 1);
      else if (operation.type === 'move') {
        const item = next.items.splice(at, 1)[0];
        insert(next.items, { ...item, day: operation.day ?? item.day, period: operation.period ?? item.period }, operation.index);
      } else if (operation.type === 'update') {
        assert(operation.patch && typeof operation.patch === 'object' && !Object.hasOwn(operation.patch, 'id'), '更新不能改变卡片编号。');
        const item = { ...next.items[at], ...clone(operation.patch) };
        for (const key of operation.clearFields || []) {
          assert(!['id', 'name', 'type', 'day', 'period'].includes(key), '更新不能删除卡片必要字段。');
          delete item[key];
        }
        next.items[at] = item;
      } else throw new TypeError('不支持这项助手修改。');
    }
  }
  // Code-fetched references do not consume schedule-edit operations or change
  // the identity/order/timing of otherwise untouched stops.
  for (const item of next.items) {
    if (Object.hasOwn(change.referenceEvidence || {}, item.id)) item.evidence = clone(change.referenceEvidence[item.id]);
  }
  assert(next.items.length > 0 && next.items.length <= 210, '行程需要 1 至 210 张卡片。');
  // Stash is personal draft content. Whole replans also keep it unless separately edited.
  const extras = { ...(previous?.extras || {}), ...(next.extras || {}), schemaVersion: 1 };
  const editor = createTripEditor(next, { stash: extras.stash || [], connections: extras.connections || [] });
  for (const { fromId, toId, mode } of transports) {
    assert(TRANSPORT_MODES.includes(mode), '交通方式不受支持。');
    editor.dispatch({ type: 'setTransport', fromId, toId, mode });
  }
  const snapshot = editor.snapshot();
  return { ...clone(snapshot.trip), extras: { ...clone(extras), stash: clone(snapshot.stash), connections: clone(snapshot.connections) } };
}
