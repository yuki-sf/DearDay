import { CONFIG, isConfigured } from './config.js';
import { apiRequest } from './api.js';
import { openCloudinaryWidget } from './cloudinary.js';
import { state, nextImageId, nextMessageId } from './state.js';

let authMode = 'login';
let syncTimer = null;
let imageFilter = 'all';
let quoteFilter = 'all';
let searchTerm = '';

const $ = (sel) => document.querySelector(sel);

const SUBTITLES = {
  dashboard: 'A little happiness, ready to publish ♡',
  images: 'Curate photos & Cloudinary moments for your manifest',
  quotes: 'Save warm words & daily notes',
  categories: 'Organize your moods and themes effortlessly',
  urls: 'Your live GitHub Pages JSON endpoints',
  settings: 'Theme, publishing & auto-sync preferences',
};

function escapeHtml(str = '') {
  return String(str).replace(/[&<>"']/g, (m) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
  ));
}

function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = 'toast';
  if (isError) el.style.borderLeftColor = 'var(--danger)';
  el.textContent = msg;
  $('#toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function openModal(title, html, onMount) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  $('#modal').classList.remove('hidden');
  onMount?.();
}

function closeModal() {
  $('#modal').classList.add('hidden');
}

function setSyncStatus(status) {
  state.syncStatus = status;
  const badge = $('#sync-badge');
  badge.className = `badge badge-${status}`;
  badge.textContent = {
    synced: 'Synced',
    unsaved: 'Unsaved',
    syncing: 'Syncing...',
    failed: 'Sync Failed',
  }[status] || status;
}

function markDirty(type) {
  setSyncStatus('unsaved');
  if (state.settings?.auto_sync_enabled) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => triggerSync(type), 1800);
  }
}

async function triggerSync(type = 'all') {
  setSyncStatus('syncing');
  try {
    const res = await apiRequest('/api/sync', 'POST', { type });
    if (res.ok) {
      setSyncStatus('synced');
      toast('Published to GitHub Pages ♡');
      await bootstrap();
    } else {
      throw new Error('Sync failed for one or more manifests.');
    }
  } catch (err) {
    setSyncStatus('failed');
    toast(err.message, true);
  }
}

async function bootstrap() {
  const data = await apiRequest('/api/bootstrap', 'GET');
  state.user = data.user;
  state.settings = data.settings || state.settings;
  state.imageCategories = data.imageCategories || [];
  state.messageCategories = data.messageCategories || [];
  state.images = data.images || [];
  state.messages = data.messages || [];
  state.syncMeta = { images: null, messages: null };
  for (const row of data.syncMeta || []) state.syncMeta[row.manifest_type] = row;
  document.documentElement.setAttribute('data-theme', state.settings.theme || 'light');
  renderView();
}

function switchTab(tab) {
  state.activeTab = tab;
  searchTerm = '';
  document.querySelectorAll('.nav-item, .dock-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  renderView();
}

async function copyText(text, label = 'Copied!') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    toast('Could not copy to clipboard', true);
  }
}

function openImportModal(defaultType = 'images') {
  openModal('Import / Update manifest.json', `
    <form id="import-form" class="stack">
      <label>Manifest Type
        <select id="import-type">
          <option value="images" ${defaultType === 'images' ? 'selected' : ''}>Images manifest ({"images": [...]})</option>
          <option value="messages" ${defaultType === 'messages' ? 'selected' : ''}>Quotes manifest ({"messages": [...]})</option>
        </select>
      </label>
      <label>Update Mode
        <select id="import-mode">
          <option value="merge">Merge (add new &amp; update matching IDs)</option>
          <option value="replace">Replace all existing entries</option>
        </select>
      </label>
      <label>Upload .json file (optional)
        <input type="file" id="import-file" accept=".json,application/json" />
      </label>
      <label>Or paste JSON content
        <textarea id="import-json" required placeholder='{"images":[{"id":"001","url":"https://...","category":"general"}]}' style="font-family:monospace;font-size:0.82rem;min-height:140px;"></textarea>
      </label>
      <button type="submit" class="btn btn-primary">Import &amp; Update Manifest ♡</button>
    </form>
  `, () => {
    $('#import-file').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      $('#import-json').value = await file.text();
    };

    $('#import-form').onsubmit = async (e) => {
      e.preventDefault();
      let parsed;
      try {
        parsed = JSON.parse($('#import-json').value.trim());
      } catch {
        toast('Invalid JSON format. Please check commas and quotes.', true);
        return;
      }

      const type = $('#import-type').value;
      const mode = $('#import-mode').value;
      try {
        const res = await apiRequest('/api/import', 'POST', { type, mode, data: parsed });
        closeModal();
        await bootstrap();
        markDirty(type);
        toast(`Imported ${res.imported} ${type} ♡`);
      } catch (err) {
        toast(err.message, true);
      }
    };
  });
}

function renderView() {
  const c = $('#view-container');
  $('#page-title').textContent = state.activeTab === 'urls'
    ? 'Manifest URLs'
    : state.activeTab.charAt(0).toUpperCase() + state.activeTab.slice(1);
  $('#page-subtitle').textContent = SUBTITLES[state.activeTab] || '';

  if (state.activeTab === 'dashboard') {
    const lastSync = state.syncMeta.images?.last_synced_at || state.syncMeta.messages?.last_synced_at;
    c.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-pill">◫</div>
          <div class="muted">Total Images</div>
          <div class="stat-value">${state.images.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-pill">❝</div>
          <div class="muted">Total Quotes</div>
          <div class="stat-value">${state.messages.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-pill">◈</div>
          <div class="muted">Image Categories</div>
          <div class="stat-value">${state.imageCategories.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-pill">♡</div>
          <div class="muted">Quote Categories</div>
          <div class="stat-value">${state.messageCategories.length}</div>
        </div>
      </div>

      <div class="card stack">
        <h3>Quick Actions</h3>
        <div class="row">
          <button class="btn btn-primary" id="qa-img">Upload Images</button>
          <button class="btn btn-soft" id="qa-msg">Add a Quote</button>
          <button class="btn btn-ghost" id="qa-url">Copy Manifest URLs</button>
        </div>
        <p class="muted">Last synced: ${lastSync ? new Date(lastSync).toLocaleString() : 'Not synced yet'}</p>
      </div>
    `;
    $('#qa-img').onclick = () => switchTab('images');
    $('#qa-msg').onclick = () => switchTab('quotes');
    $('#qa-url').onclick = () => switchTab('urls');
  }

  else if (state.activeTab === 'images') {
    const cats = state.imageCategories.map((x) => x.name);
    const filtered = state.images.filter((img) => {
      const matchCat = imageFilter === 'all' || img.category === imageFilter;
      const q = searchTerm.toLowerCase();
      const matchSearch = !q || img.image_id.toLowerCase().includes(q) || img.category.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });

    c.innerHTML = `
      <div class="card stack">
        <div class="row-between">
          <div class="row">
            <button class="btn btn-primary" id="btn-upload-img">Upload via Cloudinary</button>
            <button class="btn btn-soft" id="btn-add-img">Add URL Manually</button>
            <button class="btn btn-ghost" id="btn-import-img">Import JSON</button>
          </div>
          <input type="search" id="img-search" value="${escapeHtml(searchTerm)}" placeholder="Search ID or category..." style="max-width:240px;" />
        </div>
        <div class="row">
          <button class="filter-pill ${imageFilter === 'all' ? 'active' : ''}" data-cat="all">All (${state.images.length})</button>
          ${cats.map((cat) => `<button class="filter-pill ${imageFilter === cat ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`).join('')}
        </div>
      </div>

      ${filtered.length ? `
        <div class="gallery-grid">
          ${filtered.map((img) => `
            <div class="image-card">
              <div class="image-thumb-wrap">
                <img src="${escapeHtml(img.cloudinary_url)}" alt="${escapeHtml(img.image_id)}" data-preview="${escapeHtml(img.cloudinary_url)}" />
                <span class="image-id-chip">#${escapeHtml(img.image_id)}</span>
              </div>
              <div class="image-card-body">
                <div class="row-between">
                  <span class="cat-chip">${escapeHtml(img.category)}</span>
                  <button class="btn btn-danger btn-sm del-img" data-id="${img.id}">Delete</button>
                </div>
              </div>
            </div>`).join('')}
        </div>
      ` : `
        <div class="card empty-state">
          <div class="empty-heart">♡</div>
          <h3>A day ready to be remembered</h3>
          <p class="muted">No images match yet. Upload from Cloudinary or paste an image URL.</p>
        </div>
      `}
    `;

    $('#img-search').oninput = (e) => { searchTerm = e.target.value; renderView(); };
    c.querySelectorAll('.filter-pill').forEach((p) => {
      p.onclick = () => { imageFilter = p.dataset.cat; renderView(); };
    });
    $('#btn-upload-img').onclick = () => openCloudinaryWidget(async (url) => {
      const cat = state.imageCategories[0]?.name || 'general';
      await apiRequest('/api/images', 'POST', { image_id: nextImageId(state.images), cloudinary_url: url, category: cat });
      await bootstrap();
      markDirty('images');
      toast('Image added ♡');
    }, (err) => toast(err.message, true));

    $('#btn-add-img').onclick = () => {
      const options = cats.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
      openModal('Add Image URL', `
        <form id="add-img-form" class="stack">
          <label>Cloudinary Image URL
            <input type="url" id="modal-img-url" required placeholder="https://res.cloudinary.com/..." />
          </label>
          <label>Category
            <select id="modal-img-cat">${options || '<option value="general">general</option>'}</select>
          </label>
          <button type="submit" class="btn btn-primary">Save Image</button>
        </form>
      `, () => {
        $('#add-img-form').onsubmit = async (e) => {
          e.preventDefault();
          await apiRequest('/api/images', 'POST', {
            image_id: nextImageId(state.images),
            cloudinary_url: $('#modal-img-url').value.trim(),
            category: $('#modal-img-cat').value,
          });
          closeModal();
          await bootstrap();
          markDirty('images');
          toast('Image saved ♡');
        };
      });
    };
    $('#btn-import-img').onclick = () => openImportModal('images');

    c.querySelectorAll('img[data-preview]').forEach((el) => {
      el.onclick = () => openModal('Image Preview', `<img src="${el.dataset.preview}" style="width:100%;border-radius:16px;" />`);
    });

    c.querySelectorAll('.del-img').forEach((btn) => {
      btn.onclick = () => openModal('Remove image?', `
        <p class="muted">This removes the entry from your manifest JSON. Your original file on Cloudinary will stay untouched.</p>
        <div class="row" style="justify-content:flex-end;">
          <button class="btn btn-ghost btn-sm" id="cancel-del">Cancel</button>
          <button class="btn btn-danger btn-sm" id="confirm-del">Remove</button>
        </div>
      `, () => {
        $('#cancel-del').onclick = closeModal;
        $('#confirm-del').onclick = async () => {
          await apiRequest(`/api/images/${btn.dataset.id}`, 'DELETE');
          closeModal();
          await bootstrap();
          markDirty('images');
          toast('Image removed');
        };
      });
    });
  }

  else if (state.activeTab === 'quotes') {
    const cats = state.messageCategories.map((x) => x.name);
    const filtered = state.messages.filter((m) => {
      const matchCat = quoteFilter === 'all' || m.category === quoteFilter;
      const q = searchTerm.toLowerCase();
      const matchSearch = !q || m.text.toLowerCase().includes(q) || m.message_id.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });

    c.innerHTML = `
      <div class="card stack">
        <div class="row-between">
          <button class="btn btn-primary" id="btn-add-msg">+ Add Quote</button>
          <button class="btn btn-ghost" id="btn-import-msg">Import JSON</button>
          <input type="search" id="msg-search" value="${escapeHtml(searchTerm)}" placeholder="Search quotes..." style="max-width:240px;" />
        </div>
        <div class="row">
          <button class="filter-pill ${quoteFilter === 'all' ? 'active' : ''}" data-cat="all">All (${state.messages.length})</button>
          ${cats.map((cat) => `<button class="filter-pill ${quoteFilter === cat ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`).join('')}
        </div>
      </div>

      ${filtered.length ? `
        <div class="stack">
          ${filtered.map((m) => `
            <div class="quote-card">
              <div class="row-between">
                <strong style="color:var(--primary);font-size:0.85rem;">${escapeHtml(m.message_id)}</strong>
                <span class="cat-chip">${escapeHtml(m.category)}</span>
              </div>
              <p class="quote-text">“${escapeHtml(m.text)}”</p>
              <div class="row">
                <button class="btn btn-soft btn-sm copy-msg" data-text="${escapeHtml(m.text)}">Copy text</button>
                <button class="btn btn-danger btn-sm del-msg" data-id="${m.id}">Delete</button>
              </div>
            </div>`).join('')}
        </div>
      ` : `
        <div class="card empty-state">
          <div class="empty-heart">❝</div>
          <h3>No quotes here yet</h3>
          <p class="muted">Save your first quote to publish it in your messages manifest.</p>
        </div>
      `}
    `;

    $('#msg-search').oninput = (e) => { searchTerm = e.target.value; renderView(); };
    c.querySelectorAll('.filter-pill').forEach((p) => {
      p.onclick = () => { quoteFilter = p.dataset.cat; renderView(); };
    });
    c.querySelectorAll('.copy-msg').forEach((b) => {
      b.onclick = () => copyText(b.dataset.text, 'Quote copied ♡');
    });

    $('#btn-add-msg').onclick = () => {
      const options = cats.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
      openModal('New Quote', `
        <form id="add-msg-form" class="stack">
          <label>Quote Text
            <textarea id="modal-msg-text" required placeholder="Write something worth remembering..."></textarea>
          </label>
          <label>Category
            <select id="modal-msg-cat">${options || '<option value="Motivational">Motivational</option>'}</select>
          </label>
          <button type="submit" class="btn btn-primary">Save Quote ♡</button>
        </form>
      `, () => {
        $('#add-msg-form').onsubmit = async (e) => {
          e.preventDefault();
          await apiRequest('/api/messages', 'POST', {
            message_id: nextMessageId(state.messages),
            text: $('#modal-msg-text').value.trim(),
            category: $('#modal-msg-cat').value,
          });
          closeModal();
          await bootstrap();
          markDirty('messages');
          toast('Quote saved ♡');
        };
      });
    };

    $('#btn-import-msg').onclick = () => openImportModal('messages');

    c.querySelectorAll('.del-msg').forEach((btn) => {
      btn.onclick = () => openModal('Delete quote?', `
        <p class="muted">This quote will be removed from your manifest on the next sync.</p>
        <div class="row" style="justify-content:flex-end;">
          <button class="btn btn-ghost btn-sm" id="cancel-del">Cancel</button>
          <button class="btn btn-danger btn-sm" id="confirm-del">Delete</button>
        </div>
      `, () => {
        $('#cancel-del').onclick = closeModal;
        $('#confirm-del').onclick = async () => {
          await apiRequest(`/api/messages/${btn.dataset.id}`, 'DELETE');
          closeModal();
          await bootstrap();
          markDirty('messages');
          toast('Quote deleted');
        };
      });
    });
  }

  else if (state.activeTab === 'categories') {
    c.innerHTML = `
      <div class="card stack">
        <div class="row-between">
          <h3>Image Categories</h3>
          <button class="btn btn-soft btn-sm" id="add-img-cat">+ New Category</button>
        </div>
        <div class="row">${state.imageCategories.map((x) => `<span class="cat-chip">${escapeHtml(x.name)}</span>`).join('')}</div>
      </div>
      <div class="card stack">
        <div class="row-between">
          <h3>Quote Categories</h3>
          <button class="btn btn-soft btn-sm" id="add-msg-cat">+ New Category</button>
        </div>
        <div class="row">${state.messageCategories.map((x) => `<span class="cat-chip">${escapeHtml(x.name)}</span>`).join('')}</div>
      </div>
    `;
    const openCatModal = (type, label) => openModal(`New ${label} Category`, `
      <form id="cat-form" class="stack">
        <label>Category Name <input id="cat-name" required placeholder="e.g. Memories" /></label>
        <button type="submit" class="btn btn-primary">Create Category</button>
      </form>
    `, () => {
      $('#cat-form').onsubmit = async (e) => {
        e.preventDefault();
        await apiRequest('/api/categories', 'POST', { type, name: $('#cat-name').value.trim() });
        closeModal();
        await bootstrap();
        toast('Category created');
      };
    });
    $('#add-img-cat').onclick = () => openCatModal('images', 'Image');
    $('#add-msg-cat').onclick = () => openCatModal('messages', 'Quote');
  }

  else if (state.activeTab === 'urls') {
    const imgUrl = `${CONFIG.GITHUB_PAGES_BASE_URL}/users/${state.user.id}/images.json`;
    const msgUrl = `${CONFIG.GITHUB_PAGES_BASE_URL}/users/${state.user.id}/messages.json`;
    c.innerHTML = `
      <div class="card stack">
        <h3>Public Manifest Endpoints</h3>
        <label>Images Manifest URL
          <div class="row" style="flex-wrap:nowrap;">
            <input readonly value="${escapeHtml(imgUrl)}" />
            <button class="btn btn-soft btn-sm" id="copy-img-url">Copy</button>
          </div>
        </label>
        <label>Messages Manifest URL
          <div class="row" style="flex-wrap:nowrap;">
            <input readonly value="${escapeHtml(msgUrl)}" />
            <button class="btn btn-soft btn-sm" id="copy-msg-url">Copy</button>
          </div>
        </label>
      </div>
    `;
    $('#copy-img-url').onclick = () => copyText(imgUrl, 'Images URL copied');
    $('#copy-msg-url').onclick = () => copyText(msgUrl, 'Messages URL copied');
  }

  else if (state.activeTab === 'settings') {
    c.innerHTML = `
      <div class="card stack">
        <h3>Sync &amp; Publishing</h3>
        <label class="row" style="cursor:pointer;">
          <input type="checkbox" id="set-auto" style="width:auto;" ${state.settings.auto_sync_enabled ? 'checked' : ''} />
          <span>Auto-sync to GitHub when I make changes</span>
        </label>
        <label class="row" style="cursor:pointer;">
          <input type="checkbox" id="set-pub" style="width:auto;" ${state.settings.public_publishing_enabled ? 'checked' : ''} />
          <span>List my manifests in the public <code>index.json</code> directory</span>
        </label>
      </div>
    `;
    $('#set-auto').onchange = async (e) => {
      await apiRequest('/api/settings', 'PATCH', { auto_sync_enabled: e.target.checked });
      await bootstrap();
      toast('Settings updated');
    };
    $('#set-pub').onchange = async (e) => {
      await apiRequest('/api/settings', 'PATCH', { public_publishing_enabled: e.target.checked });
      await bootstrap();
      toast('Publishing visibility updated');
    };
  }
}

function showAuth() {
  $('#auth-view').classList.remove('hidden');
  $('#app-shell').classList.add('hidden');
  if (!isConfigured()) $('#setup-banner').classList.remove('hidden');
}

function showApp() {
  $('#auth-view').classList.add('hidden');
  $('#app-shell').classList.remove('hidden');
}

$('#toggle-signup').onclick = () => {
  authMode = authMode === 'signup' ? 'login' : 'signup';
  $('#auth-submit').textContent = authMode === 'signup' ? 'Create Account ♡' : 'Sign In ♡';
  $('#name-group').classList.toggle('hidden', authMode !== 'signup');
  $('#password-group').classList.remove('hidden');
};

$('#toggle-forgot').onclick = () => {
  authMode = 'forgot';
  $('#auth-submit').textContent = 'Send Reset Link';
  $('#password-group').classList.add('hidden');
  $('#name-group').classList.add('hidden');
};

$('#auth-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const email = $('#auth-email').value.trim();
    const password = $('#auth-password').value;
    const display_name = $('#auth-name').value.trim();
    if (authMode === 'login') {
      await apiRequest('/api/auth/login', 'POST', { email, password });
    } else if (authMode === 'signup') {
      await apiRequest('/api/auth/register', 'POST', { email, password, display_name });
    } else {
      const res = await apiRequest('/api/auth/forgot-password', 'POST', { email });
      toast(res.message);
      return;
    }
    showApp();
    await bootstrap();
  } catch (err) {
    toast(err.message, true);
  }
};

document.querySelectorAll('.nav-item, .dock-item').forEach((btn) => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});
$('#sync-now-btn').onclick = () => triggerSync('all');
$('#theme-toggle').onclick = async () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  await apiRequest('/api/settings', 'PATCH', { theme: next }).catch(() => {});
};
$('#logout-btn').onclick = async () => {
  await apiRequest('/api/auth/logout', 'POST').catch(() => {});
  showAuth();
};
$('#modal-close').onclick = closeModal;
$('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };

(async () => {
  if (!isConfigured()) { showAuth(); return; }
  try {
    await bootstrap();
    showApp();
  } catch {
    showAuth();
  }
})();
