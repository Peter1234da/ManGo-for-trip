// Only independent reads share a batch. Reads of discovered IDs, writes and
// exact-fact checks (which constrain shared source evidence) and final proposals
// are barriers: they must observe all preceding results.
const independentReads = new Set([
  'search_card_library', 'search_material_library', 'search_places',
  'search_knowledge_places', 'search_travel_knowledge',
  'search_web', 'search_train', 'search_flight', 'research_destination', 'get_weather', 'calculate_budget',
]);

export async function executeToolCalls(calls, execute, { checkDeadline, onBatch }) {
  const results = [];
  for (let index = 0; index < calls.length;) {
    checkDeadline();
    const batch = [calls[index++]];
    if (independentReads.has(batch[0].function?.name)) {
      while (batch.length < 3 && index < calls.length && independentReads.has(calls[index].function?.name)) {
        batch.push(calls[index++]);
      }
    }
    const startedAt = Date.now();
    // Wait for every started call even when cancellation rejects one of them.
    // Results enter model history in original order, not network finish order.
    const settled = await Promise.allSettled(batch.map(execute));
    onBatch({ count: batch.length, durationMs: Date.now() - startedAt });
    checkDeadline();
    const rejected = settled.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    results.push(...settled.map(result => result.value));
  }
  return results;
}

export const toolStages = Object.freeze({
  search_card_library: 'cards', search_material_library: 'cards', search_places: 'places',
  search_knowledge_places: 'knowledge', lookup_place_facts: 'knowledge', search_travel_knowledge: 'knowledge',
  read_knowledge_source: 'knowledge', search_web: 'search', research_destination: 'search',
  read_source: 'search', search_train: 'search', search_flight: 'search', get_weather: 'weather', calculate_budget: 'budget',
});

export function toolOutcome(result) {
  if (Array.isArray(result?.research)) {
    const outcomes = result.research.map(toolOutcome);
    if (!outcomes.length || outcomes.every(value => value === 'unavailable')) return 'unavailable';
    if (outcomes.every(value => value === 'empty')) return 'empty';
    return outcomes.every(value => value === 'complete') ? 'complete' : 'partial';
  }
  // Catalog misses carry an explanation in error, but are completed empty reads.
  if (result?.status === 'empty' || result?.status === 'not_found') return 'empty';
  if (result?.error || result?.status === 'unavailable' || result?.status === 'error') return 'unavailable';
  if (result?.degraded || result?.status === 'partial' || result?.status === 'local_partial') return 'partial';
  if (result?.sources?.length && Array.isArray(result?.results) && !result.results.length) return 'partial';
  if (['places', 'cards', 'assets', 'results'].some(key => Array.isArray(result?.[key]) && result[key].length === 0)) return 'empty';
  return 'complete';
}

// Amounts are caller-supplied inputs, never inferred from prose or unknown prices.
// Integer minor units avoid floating point money errors; currencies stay separate.
export function calculateBudget({ currency, items }) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || !Array.isArray(items) || !items.length || items.length > 100) {
    throw new Error('预算需要一种三字母货币代码和 1–100 条费用。不同货币分开计算。');
  }
  let knownSubtotalMinor = 0;
  const lines = items.map(item => {
    if (!item || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 120 || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000 ||
      (item.unitAmountMinor !== null && (!Number.isSafeInteger(item.unitAmountMinor) || item.unitAmountMinor < 0))) {
      throw new Error('费用名称、数量或金额无效；金额用最小货币单位整数，未知单价用 null。');
    }
    const totalMinor = item.unitAmountMinor === null ? null : item.unitAmountMinor * item.quantity;
    if (totalMinor !== null) {
      if (!Number.isSafeInteger(totalMinor) || !Number.isSafeInteger(knownSubtotalMinor + totalMinor)) throw new Error('金额超出精确计算范围。');
      knownSubtotalMinor += totalMinor;
    }
    return { label: item.label.trim(), quantity: item.quantity, unitAmountMinor: item.unitAmountMinor, totalMinor };
  });
  const unknownItems = lines.filter(item => item.totalMinor === null).map(item => item.label);
  return { status: unknownItems.length ? 'partial' : 'ok', currency, lines, knownSubtotalMinor,
    totalMinor: unknownItems.length ? null : knownSubtotalMinor, unknownItems,
    note: '仅核算输入金额，不核实票价、库存、汇率或费用是否收齐；有未知项时已知小计不是整趟总预算。' };
}
