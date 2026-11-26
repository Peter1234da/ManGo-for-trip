"use client";
import { useRef, useState } from 'react';
import { Button } from '@/components/mango';
import { UserAvatar } from '@/components/mango/UserAvatar';
import { useTravel } from '@/components/mango/travel/TravelProvider';
import type { AccountProfile, AvatarInput } from '@/components/mango/travel/identity';
import { AVATAR_MAX_BYTES } from '@/lib/mango/avatar-presets.mjs';

/** Square-crops and shrinks a photo from the album into the avatar the account keeps. */
export async function prepareAvatar(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
  if (file.size > 20 * 1024 * 1024) throw new Error('请选择小于 20 MB 的图片。');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
    const context = canvas.getContext('2d'); if (!context) throw new Error('当前浏览器暂时无法处理图片。');
    context.fillStyle = '#fff6df'; context.fillRect(0, 0, 256, 256);
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
    const dataUrl = canvas.toDataURL('image/jpeg', .85);
    if ((dataUrl.split(',')[1]?.length || 0) * .75 > AVATAR_MAX_BYTES) throw new Error('图片压缩后仍偏大，请换一张试试。');
    return dataUrl;
  } finally { bitmap.close(); }
}

/** 修改头像: the avatar large, with one way to change it: a photo from the album. Preset avatars are gone. A choice takes effect and saves as soon as it is
 *  tapped, so there is no save step; if saving fails, the avatar goes back to the one that is really saved. */
export function AvatarSettings() {
  const { account, updateAvatar } = useTravel();
  const [selection, setSelection] = useState<AvatarInput | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null), wanted = useRef<AvatarInput | null>(null), saving = useRef(false);
  const preview: AccountProfile['avatar'] | undefined = selection?.kind === 'custom' ? { kind: 'custom', url: selection.dataUrl } : selection || account?.avatar;
  /** Only the latest tap needs saving: taps made during a save replace what is saved next. */
  const pick = async (choice: AvatarInput) => {
    setSelection(choice); setMessage(''); wanted.current = choice;
    if (saving.current) return;
    saving.current = true;
    try { while (wanted.current) { const next = wanted.current; wanted.current = null; await updateAvatar(next); } }
    catch (error) { wanted.current = null; setSelection(null); setMessage((error as Error).message); }
    finally { saving.current = false; }
  };
  const choose = async (file?: File) => {
    if (!file) return;
    setBusy(true); setMessage('');
    try { await pick({ kind: 'custom', dataUrl: await prepareAvatar(file) }); }
    catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  };
  const previewKey = preview?.kind === 'custom' ? preview.url : preview?.preset;
  return <div className="mg-avatar-editor">
    <span className="mg-avatar-editor__preview"><span key={previewKey} className="mg-avatar-editor__face"><UserAvatar avatar={preview} size={112} /></span></span>
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void choose(file); }} />
    <Button variant="soft" disabled={busy || !account} onClick={() => input.current?.click()}>{busy ? '正在处理…' : '从相册选择'}</Button>
    <p className="mg-avatar-editor__message" role="status" aria-live="polite">{message}</p>
  </div>;
}
