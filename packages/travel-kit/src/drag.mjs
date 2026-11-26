import { hitTestDrop, screenToCanvas } from './canvas.mjs';

/**
 * Pointer-event-independent drag state. Coordinates are relative to the canvas
 * viewport (subtract getBoundingClientRect left/top before calling).
 * The host UI owns pointer capture, painting the preview and auto-scrolling.
 */
export function createDragController({ editor, library, getModel, getCamera,
  canEdit = () => true, onPreview = () => {}, onCommit = () => {}, threshold = 6 }) {
  let active = null;
  const clear = () => { active = null; onPreview(null); };
  function start({ pointerId, source, point }) {
    if (!canEdit() || active) return false;
    if (!['item', 'card', 'stash'].includes(source.kind)) throw new Error('拖动来源不正确。');
    active = { pointerId, source: { ...source }, origin: { ...point }, moved: false, target: null, zone: 'canvas' };
    return true;
  }
  function move({ pointerId, point, zone = 'canvas' }) {
    if (!active || active.pointerId !== pointerId) return null;
    if (!canEdit()) { clear(); return null; }
    active.moved ||= Math.hypot(point.x - active.origin.x, point.y - active.origin.y) >= threshold;
    active.zone = zone;
    active.target = active.moved && zone === 'canvas'
      ? hitTestDrop(getModel(), screenToCanvas(point, getCamera()), { draggedItemId: active.source.kind === 'item' ? active.source.id : undefined })
      : null;
    const preview = active.moved ? { source: { ...active.source }, point: { ...point }, target: active.target ? { ...active.target } : null,
      canDrop: !!active.target || (zone === 'stash' && active.source.kind === 'item'), zone } : null;
    onPreview(preview); return preview;
  }
  function end(input) {
    if (!active || active.pointerId !== input.pointerId) return false;
    move({ ...input, zone: input.zone ?? active.zone });
    if (!active) return false;
    const drop = active; clear();
    if (!drop.moved || !canEdit()) return false;
    const before = editor.snapshot();
    if (drop.zone === 'stash' && drop.source.kind === 'item') editor.dispatch({ type: 'stash', itemId: drop.source.id });
    else if (drop.target) {
      if (drop.source.kind === 'card') {
        const item = library.createVisit(drop.source.id, { id: 'visit-' + globalThis.crypto.randomUUID(), ...drop.target });
        editor.dispatch({ type: 'insert', item, ...drop.target });
      } else editor.dispatch({ type: drop.source.kind === 'stash' ? 'restore' : 'move', itemId: drop.source.id, ...drop.target });
    }
    const changed = before !== editor.snapshot();
    if (changed) onCommit(editor.snapshot());
    return changed;
  }
  return Object.freeze({ start, move, end, cancel: clear });
}
