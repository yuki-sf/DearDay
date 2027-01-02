export const state = {
  user: null,
  settings: { public_publishing_enabled: 1, auto_sync_enabled: 1, theme: 'light' },
  images: [],
  messages: [],
  imageCategories: [],
  messageCategories: [],
  syncMeta: { images: null, messages: null },
  activeTab: 'dashboard',
  syncStatus: 'synced',
};

export function nextImageId(images) {
  let max = 0;
  for (const img of images) {
    const n = parseInt(String(img.image_id).replace(/\D/g, ''), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  const existing = new Set(images.map((i) => i.image_id));
  let candidate = max + 1;
  while (existing.has(String(candidate).padStart(3, '0'))) candidate++;
  return String(candidate).padStart(3, '0');
}

export function nextMessageId(messages) {
  let max = 0;
  for (const msg of messages) {
    const n = parseInt(String(msg.message_id).replace(/\D/g, ''), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  const existing = new Set(messages.map((m) => m.message_id));
  let candidate = max + 1;
  while (existing.has(`day-${String(candidate).padStart(3, '0')}`)) candidate++;
  return `day-${String(candidate).padStart(3, '0')}`;
}
