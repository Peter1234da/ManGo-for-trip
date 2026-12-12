// A district and brand can be shared by neighbouring hotels. Keep all of
// the property name (including the branch), ignoring only typography.
const normalized = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\s·•()【】「」\-–—]/gu, '');

export function namesHotel(hotel, title) {
  const name = normalized(hotel);
  return name.length >= 4 && normalized(title).includes(name);
}
