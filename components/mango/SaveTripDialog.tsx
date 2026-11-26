"use client";

import { useEffect, useId, useRef, useState } from "react";
import { reverseEntrance } from "./motion";

/** Asked once when leaving the canvas with unsaved work: 保存 / 不保存 / 继续修改. */
export function SaveTripDialog({ savedBefore, changed, onSave, onSaved, onDiscard, onStay }: {
  /** The trip already has a saved version, so this is about the changes. */
  savedBefore: boolean;
  /** Something was changed on the canvas this visit, so 不保存 takes it back. */
  changed: boolean;
  /** Saves the trip; when it rejects, the message stays in the dialog and nothing closes. */
  onSave(): Promise<void>;
  /** Runs after a successful save, once the dialog has closed. */
  onSaved(): void;
  onDiscard(): void;
  onStay(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const titleId = useId(), descriptionId = useId();
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const close = async (action: "save" | "discard" | "stay") => {
    const node = dialog.current;
    if (!node || closing.current || saving) return;
    if (action === "save") {
      setSaving(true); setError("");
      try { await onSave(); }
      catch (e) { setError(e instanceof Error ? e.message : "保存没有完成，再试一次。"); setSaving(false); return; }
    }
    closing.current = true;
    await reverseEntrance(node, ["mg-alert-in", "mg-alert-backdrop-in"]);
    if (!node.isConnected) return;
    node.close();
    if (action === "stay") onStay(); else if (action === "discard") onDiscard(); else onSaved();
  };
  return <dialog ref={dialog} className="mg mg-save-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); void close("stay"); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) void close("stay");
    }}>
    <div className="mg-save-dialog__body">
      <h2 id={titleId}>{savedBefore ? "这次的改动要保存吗？" : "保存这个行程吗？"}</h2>
      <p id={descriptionId}>{changed ? "不保存的话，刚才在画布里的改动会撤回。" : "保存后，在“我的行程”里随时能找到它。"}</p>
      {error && <p className="mg-save-dialog__error" role="alert">{error}</p>}
    </div>
    <div className="mg-save-dialog__actions">
      <button type="button" className="mg-save-dialog__secondary" disabled={saving} onClick={() => { void close("discard"); }}>不保存</button>
      <button type="button" className="mg-save-dialog__primary" autoFocus disabled={saving} onClick={() => { void close("save"); }}>{saving ? "保存中…" : "保存"}</button>
    </div>
    <button type="button" className="mg-save-dialog__stay" disabled={saving} onClick={() => { void close("stay"); }}>继续修改</button>
  </dialog>;
}
