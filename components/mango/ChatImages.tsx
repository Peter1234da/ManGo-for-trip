"use client";
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { useTravel } from './travel/TravelProvider';
import { readChatImage } from './travel/chat-images';
import type { ChatImage } from './travel/types';

function Picture({ image, onRemove }: { image: ChatImage; onRemove?: () => void }) {
  const { session } = useTravel(), owner = session.userId;
  const [loaded, setLoaded] = useState<{ key: string; url?: string; error?: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), key = JSON.stringify([owner, image.id]);
  useEffect(() => {
    let active = true;
    if (owner) void readChatImage(owner, image.id).then(url => { if (active) setLoaded({ key, url }); }, error => { if (active) setLoaded({ key, error: error.message }); });
    return () => { active = false; };
  }, [owner, image.id, key]);
  const current = loaded?.key === key ? loaded : null;
  return <div className="mg-chat-image">
    <button type="button" className="mg-chat-image__open" disabled={!current?.url} aria-label={`查看图片：${image.name}`} onClick={() => dialog.current?.showModal()}>
      {current?.url ? <img src={current.url} alt={image.name || '已添加的图片'} /> : <span>{current?.error || '读取图片…'}</span>}
    </button>
    {onRemove && <button type="button" className="mg-chat-image__remove" aria-label={`移除图片：${image.name}`} onClick={onRemove}><Icon name="close" size={16} /></button>}
    <dialog ref={dialog} className="mg-chat-image__dialog" aria-label="图片预览" onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <button type="button" className="mg-icon-btn mg-icon-btn--solid" aria-label="关闭图片预览" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      {current?.url && <img src={current.url} alt={image.name || '图片预览'} />}
    </dialog>
  </div>;
}
export function ChatImages({ images, onRemove }: { images: ChatImage[]; onRemove?: (id: string) => void }) {
  return <div className="mg-chat-images" aria-label={onRemove ? '待发送的图片' : '消息中的图片'}>{images.map(image => <Picture key={image.id} image={image} onRemove={onRemove ? () => onRemove(image.id) : undefined} />)}</div>;
}
