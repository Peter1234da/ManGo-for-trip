/** Wiring reference only; importing this file has no side effects or writes. */
import { createTravelLibrary, createTripEditor, createDragController, buildCanvasModel,
  buildPosterModel, createAmapRouteResolver, refreshTransport, createSaveAction } from '../src/index.mjs';
import type { TripDocument, SavePayload } from '../src/index.mjs';

export function prepareWorkspace(trip: TripDocument, persist: (payload: SavePayload, context: { expectedRevision: number }) => Promise<{ revision: number }>) {
  const library = createTravelLibrary({ assetBaseUrl: '/travel-kit-assets' });
  const editor = createTripEditor(trip);
  let camera = { x: 0, y: 0, zoom: 1 };
  const model = () => buildCanvasModel(editor.snapshot(), { library });
  const resolve = createAmapRouteResolver();
  const drag = createDragController({ editor, library, getModel: model, getCamera: () => camera,
    onCommit: () => { void refreshTransport(editor, resolve); },
  });
  const save = createSaveAction(editor, persist, { revision: trip.revision || 0 });
  return { library, editor, model, drag,
    setCamera(value: typeof camera) { camera = value; },
    // Wire to an explicit Confirm and Save action. No autosave on pointer move.
    async confirm() { return save(); },
    async saveAndPreparePoster() { return buildPosterModel(await save(), { library }); },
  };
}
