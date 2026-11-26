export const CHAT_IMAGE_LIMITS = Object.freeze({ perMessage: 3, perContext: 6, sourceBytes: 20 * 1024 * 1024, bytes: 768 * 1024, maxEdge: 1600 });
export const IMAGE_ONLY_PROMPT = '请帮我识别图片中的景点，并说明判断依据；无法确定时请告诉我。';
const invalid = message => Object.assign(new Error(message), { status: 400, code: 'INVALID_IMAGES' });

function validateChatImages(value = []) {
  if (!Array.isArray(value) || value.length > CHAT_IMAGE_LIMITS.perMessage) throw invalid('每条消息最多添加3张图片。');
  return value.map(image => {
    const url = image?.dataUrl;
    if (typeof url !== 'string' || url.length > CHAT_IMAGE_LIMITS.bytes * 4 / 3 + 100) throw invalid('图片过大，请重新选择或压缩图片。');
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!match || match[2].length % 4 !== 0) throw invalid('图片需要有效的 JPG、PNG 或 WebP 内容。');
    const bytes = match[2].length * 3 / 4 - (match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0);
    if (bytes < 12 || bytes > CHAT_IMAGE_LIMITS.bytes) throw invalid('图片内容为空或超过大小限制。');
    const header = atob(match[2].slice(0, 32));
    const valid = match[1] === 'jpeg' ? header.startsWith('\xff\xd8\xff') : match[1] === 'png'
      ? header.startsWith('\x89PNG\r\n\x1a\n') : header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP';
    if (!valid) throw invalid('图片内容与格式不一致，请重新选择图片。');
    return { dataUrl: url };
  });
}

const content = (text, images) => images.length ? [{ type: 'text', text }, ...images.map(image => ({ type: 'image_url', image_url: { url: image.dataUrl, detail: 'auto' } }))] : text;

// Only user image parts reach the model. Names/EXIF are not scene evidence.
export function chatImageMessages(data) {
  const images = validateChatImages(data.images);
  const rows = data.messages.slice(-50).filter(message => message && ['user', 'agent'].includes(message.role) && typeof message.text === 'string' && !message.error && !['error', 'failed', 'pending'].includes(message.status));
  const last = rows.at(-1);
  if (last?.role === 'user' && (data.messageId ? last.id === data.messageId : last.text === data.input.trim())) rows.pop();
  let remaining = CHAT_IMAGE_LIMITS.perContext - images.length;
  const history = rows.toReversed().map(message => {
    const attached = message.role === 'user' ? validateChatImages(message.images) : [];
    const visible = attached.slice(0, remaining); remaining -= visible.length;
    const omitted = attached.length - visible.length + (Number.isInteger(message.imagesOmitted) && message.imagesOmitted > 0 ? message.imagesOmitted : 0);
    const text = message.text.slice(0, 8000) + (omitted ? '\n[此历史消息有图片未随本轮提供，不能声称重新看到了这些图片。]' : '');
    return { role: message.role === 'agent' ? 'assistant' : 'user', content: content(text, visible) };
  }).reverse();
  return { history, currentContent: content(data.input.trim(), images), imageCount: CHAT_IMAGE_LIMITS.perContext - remaining, currentImageCount: images.length };
}
