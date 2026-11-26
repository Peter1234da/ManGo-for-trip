import type { TripEditor, EditorSnapshot, DropTarget } from './editor.mjs';
import type { TravelLibrary } from './library.mjs';
import type { CanvasModel, CanvasPoint, CanvasCamera } from './canvas.mjs';
export interface DragSource { kind: 'item' | 'card' | 'stash'; id: string }
export interface DragInput { pointerId: number; point: CanvasPoint; zone?: 'canvas' | 'stash' | 'outside' }
export interface DragPreview { source: DragSource; point: CanvasPoint; target: DropTarget | null; canDrop: boolean; zone: string }
export function createDragController(options: {
  editor: TripEditor; library: TravelLibrary; getModel(): CanvasModel; getCamera(): CanvasCamera;
  canEdit?(): boolean; onPreview?(preview: DragPreview | null): void; onCommit?(snapshot: EditorSnapshot): void; threshold?: number;
}): {
  start(input: { pointerId: number; source: DragSource; point: CanvasPoint }): boolean;
  move(input: DragInput): DragPreview | null;
  end(input: DragInput): boolean;
  cancel(): void;
};
