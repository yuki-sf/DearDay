import { CONFIG, isConfigured } from './config.js';
import { apiRequest } from './api.js';
import { openCloudinaryWidget } from './cloudinary.js';
import { state, nextImageId, nextMessageId } from './state.js';

let authMode = 'login';
let syncTimer = null;
const $ = (sel) => document.querySelector(sel);

function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = 'toast';
  if (isError) el.style.borderLeftColor = 'var(--danger)';
  el.textContent = msg;
  $('#toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function setSyncStatus(status) {
  state.syncStatus = status;
  const badge = $('#sync-badge');
  badge.className = `badge badge-${status}`;
  badge.textContent = { synced: 'Synced', unsaved: 'Unsaved Changes', syncing: 'Syncing...', failed: 'Sync Failed' }[status] || status;
}

function markDirty(type) {
  setSyncStatus('unsaved');
  if (state.settings?.auto_sync_enabled) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => triggerSync(type), 2000);
  }
}

async function triggerSync(type = 'all') {
  setSyncStatus('syncing');
  try {
    const res = await apiRequest('/api/sync', 'POST', { type });
    if (res.ok) {
      setSyncStatus('synced');
      toast('Manifest synced to GitHub Pages');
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
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  renderView();
}

function renderView() {
  const c = $('#view-container');
  $('#page-title').textContent = state.activeTab.charAt(0).toUpperCase() + state.activeTab.slice(1);

  if (state.activeTab === 'dashboard') {
    const lastSync = state.syncMeta.images?.last_synced_at || state.syncMeta.messages?.last_synced_at;
    c.innerHTML = `
      <div class="stats-grid">
        <div class="card"><div class="muted">Total Images</div><div class="stat-value">${state.images.length}</div></div>
        <div class="card"><div class="muted">Total Quotes</div><div class="stat-value">${state.messages.length}</div></div>
        <div class="card"><div class="muted">Image Categories</div><div class="stat-value">${state.imageCategories.length}</div></div>
        <div class="card"><div class="muted">Message Categories</div><div class="stat-value">${state.messageCategories.length}</div></div>
      </div>
      <div class="card stack">
        <h3>Quick Actions</h3>
        <div class="row">
          <button class="btn btn-primary" id="qa-img">Manage Images</button>
          <button class="btn btn-ghost" id="qa-msg">Manage Quotes</button>
          <button class="btn btn-ghost" id="qa-url">Manifest URLs</button>
        </div>
        <p class="muted">Last synced: ${lastSync ? new Date(lastSync).toLocaleString() : 'Never'}</p>
      </div>`;
    $('#qa-img').onclick = () => switchTab('images');
    $('#qa-msg').onclick = () => switchTab('quotes');
    $('#qa-url').onclick = () => switchTab('urls');
  } else if (state.activeTab === 'images') {
    c.innerHTML = `
      <div class="card row">
        <button class="btn btn-primary" id="btn-upload-img">Upload via Cloudinary</button>
        <button class="btn btn-ghost" id="btn-add-img">Add URL Manually</button>
      </div>
      <div class="gallery-grid">
        ${state.images.length ? state.images.map((img) => `
          <div class="image-card">
            <img src="${img.cloudinary_url}" alt="${img.image_id}" />
            <div class="image-card-body">
              <div class="row" style="justify-content:space-between;">
                <strong>#${img.image_id}</strong><span class="badge badge-synced">${img.category}</span>
              </div>
              <button class="btn btn-danger btn-sm del-img" data-id="${img.id}">Delete</button>
            </div>
          </div>`).join('') : '<div class="card muted">No images yet. Upload or add a Cloudinary URL.</div>'}
      </div>`;
    $('#btn-upload-img').onclick = () => openCloudinaryWidget(async (url) => {
      const cat = state.imageCategories[0]?.name || 'general';
      await apiRequest('/api/images', 'POST', { image_id: nextImageId(state.images), cloudinary_url: url, category: cat });
      await bootstrap();
      markDirty('images');
      toast('Image added');
    }, (err) => toast(err.message, true));
    $('#btn-add-img').onclick = async () => {
      const url = prompt('Enter Cloudinary image URL:');
      if (!url) return;
      const cat = state.imageCategories[0]?.name || 'general';
      await apiRequest('/api/images', 'POST', { image_id: nextImageId(state.images), cloudinary_url: url.trim(), category: cat });
      await bootstrap();
      markDirty('images');
    };
    c.querySelectorAll('.del-img').forEach((btn) => btn.onclick = async () => {
      if (!confirm('Remove this entry from your manifest? (Does not delete from Cloudinary.)')) return;
      await apiRequest(`/api/images/${btn.dataset.id}`, 'DELETE');
      await bootstrap();
      markDirty('images');
    });
  } else if (state.activeTab === 'quotes') {
    c.innerHTML = `
      <div class="card row"><button class="btn btn-primary" id="btn-add-msg">Add Quote</button></div>
      <div class="stack">
        ${state.messages.length ? state.messages.map((m) => `
          <div class="card stack">
            <div class="row" style="justify-content:space-between;">
              <strong>${m.message_id}</strong><span class="badge badge-synced">${m.category}</span>
            </div>
            <p>${m.text}</p>
            <div class="row">
              <button class="btn btn-danger btn-sm del-msg" data-id="${m.id}">Delete</button>
            </div>
          </div>`).join('') : '<div class="card muted">No quotes yet. Click Add Quote to create one.</div>'}
      </div>`;
    $('#btn-add-msg').onclick = async () => {
      const text = prompt('Enter quote text:');
      if (!text) return;
      const cat = state.messageCategories[0]?.name || 'Motivational';
      await apiRequest('/api/messages', 'POST', { message_id: nextMessageId(state.messages), text: text.trim(), category: cat });
      await bootstrap();
      markDirty('messages');
    };
    c.querySelectorAll('.del-msg').forEach((btn) => btn.onclick = async () => {
      if (!confirm('Delete this quote?')) return;
      await apiRequest(`/api/messages/${btn.dataset.id}`, 'DELETE');
      await bootstrap();
      markDirty('messages');
    });
  } else if (state.activeTab === 'urls') {
    const imgUrl = `${CONFIG.GITHUB_PAGES_BASE_URL}/users/${state.user.id}/images.json`;
    const msgUrl = `${CONFIG.GITHUB_PAGES_BASE_URL}/users/${state.user.id}/messages.json`;
    c.innerHTML = `
      <div class="card stack">
        <label>Images Manifest URL<input readonly value="${imgUrl}" /></label>
        <label>Messages Manifest URL<input readonly value="${msgUrl}" /></label>
      </div>`;
  } else if (state.activeTab === 'categories') {
    c.innerHTML = `
      <div class="card stack">
        <h3>Image Categories</h3>
        <div class="row">${state.imageCategories.map((x) => `<span class="badge badge-synced">${x.name}</span>`).join('')}</div>
        <button class="btn btn-ghost btn-sm" id="add-img-cat">+ Add Image Category</button>
      </div>
      <div class="card stack">
        <h3>Message Categories</h3>
        <div class="row">${state.messageCategories.map((x) => `<span class="badge badge-synced">${x.name}</span>`).join('')}</div>
        <button class="btn btn-ghost btn-sm" id="add-msg-cat">+ Add Message Category</button>
      </div>`;
    $('#add-img-cat').onclick = async () => {
      const name = prompt('New image category:');
      if (!name) return;
      await apiRequest('/api/categories', 'POST', { type: 'images', name });
      await bootstrap();
    };
    $('#add-msg-cat').onclick = async () => {
      const name = prompt('New message category:');
      if (!name) return;
      await apiRequest('/api/categories', 'POST', { type: 'messages', name });
      await bootstrap();
    };
  } else if (state.activeTab === 'settings') {
    c.innerHTML = `
      <div class="card stack">
        <label class="row"><input type="checkbox" id="set-auto" style="width:auto;" ${state.settings.auto_sync_enabled ? 'checked' : ''} /> Auto-sync to GitHub on changes</label>
        <label class="row"><input type="checkbox" id="set-pub" style="width:auto;" ${state.settings.public_publishing_enabled ? 'checked' : ''} /> Include in public index.json</label>
      </div>`;
    $('#set-auto').onchange = async (e) => {
      await apiRequest('/api/settings', 'PATCH', { auto_sync_enabled: e.target.checked });
      await bootstrap();
    };
    $('#set-pub').onchange = async (e) => {
      await apiRequest('/api/settings', 'PATCH', { public_publishing_enabled: e.target.checked });
      await bootstrap();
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
  $('#auth-submit').textContent = authMode === 'signup' ? 'Create Account' : 'Sign In';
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

document.querySelectorAll('.nav-item').forEach((btn) => btn.onclick = () => switchTab(btn.dataset.tab));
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
$('#modal-close').onclick = () => $('#modal').classList.add('hidden');

(async () => {
  if (!isConfigured()) { showAuth(); return; }
  try {
    await bootstrap();
    showApp();
  } catch {
    showAuth();
  }
})();
