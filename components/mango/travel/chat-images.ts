import { CHAT_IMAGE_LIMITS } from '@/lib/mango/chat-images.mjs';
import type { ChatImage, Message } from './types';

// Keep pixels outside localStorage so photo chats do not displace saved trips.
// Each record is account-scoped; workspaces only persist small references.
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mango-chat-images-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('images');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('浏览器暂时无法保存图片，请检查可用空间后重试。'));
  });
}
const imageKey = (owner: string, id: string) => JSON.stringify([owner, id]);
async function store(owner: string, id: string, dataUrl: string) {
  const db = await database();
  try { await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('images', 'readwrite');
    transaction.objectStore('images').put(dataUrl, imageKey(owner, id));
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(new Error('图片未能保存在此设备，请检查可用空间后重试。'));
  }); } finally { db.close(); }
}
export async function readChatImage(owner: string, id: string): Promise<string> {
  const db = await database();
  try { return await new Promise<string>((resolve, reject) => {
    const request = db.transaction('images', 'readonly').objectStore('images').get(imageKey(owner, id));
    request.onsuccess = () => typeof request.result === 'string' ? resolve(request.result) : reject(new Error('图片在此设备已不可用，请重新添加。'));
    request.onerror = () => reject(new Error('暂时无法读取图片，请重试。'));
  }); } finally { db.close(); }
}
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取这张图片。')); reader.readAsDataURL(blob);
  });
}
export async function prepareChatImage(owner: string, file: File): Promise<ChatImage> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片；其他格式请先导出为 JPG。');
  if (!file.size || file.size > CHAT_IMAGE_LIMITS.sourceBytes) throw new Error('原图需小于20 MB，请选择尺寸更小的图片。');
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url; await image.decode().catch(() => { throw new Error('无法打开这张图片，请重新导出为 JPG 后添加。'); });
    const scale = Math.min(1, CHAT_IMAGE_LIMITS.maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d'); if (!context) throw new Error('浏览器暂时无法处理图片。');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let blob: Blob | null = null;
    for (const quality of [0.86, 0.74, 0.6]) {
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= CHAT_IMAGE_LIMITS.bytes) break;
    }
    if (!blob || blob.size > CHAT_IMAGE_LIMITS.bytes) throw new Error('图片压缩后仍过大，请裁剪到主要景点后再添加。');
    const ref: ChatImage = { id: crypto.randomUUID(), name: file.name.slice(0, 160), width: canvas.width, height: canvas.height };
    await store(owner, ref.id, await dataUrl(blob)); return ref;
  } finally { URL.revokeObjectURL(url); }
}

export async function imageRequest(owner: string, history: Pick<Message, 'id' | 'role' | 'text' | 'images'>[], current: ChatImage[]) {
  const images = await Promise.all(current.map(async image => ({ dataUrl: await readChatImage(owner, image.id) })));
  let remaining = CHAT_IMAGE_LIMITS.perContext - images.length;
  const messages = [];
  for (const message of history.toReversed()) {
    const refs = message.role === 'user' ? message.images || [] : [], picked = refs.slice(0, remaining);
    remaining -= picked.length;
    const read = await Promise.allSettled(picked.map(image => readChatImage(owner, image.id)));
    const available = read.flatMap(result => result.status === 'fulfilled' ? [{ dataUrl: result.value }] : []);
    messages.push({ id: message.id, role: message.role, text: message.text, images: available, imagesOmitted: refs.length - available.length });
  }
  return { images, messages: messages.reverse() };
}
