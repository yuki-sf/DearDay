import {
  hashPassword,
  verifyPassword,
  generateToken,
  sha256Hex,
  createSession,
  getAuthenticatedUser,
  buildSessionCookie,
  buildClearSessionCookie,
} from './auth.js';
import { provisionUserManifests, syncUserManifests, rebuildIndexJson } from './github.js';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = env.ALLOWED_ORIGIN || origin;

    const corsHeaders = {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    const json = (data, status = 200, extraHeaders = {}) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...corsHeaders, ...extraHeaders },
      });

    try {
      if (path === '/health') return json({ ok: true, service: 'manifest-manager-d1' });

      if (path === '/api/auth/register' && method === 'POST') {
        const { email, password, display_name } = await request.json();
        if (!email || !password || password.length < 8) {
          return json({ error: 'Valid email and password (min 8 characters) are required.' }, 400);
        }

        const existing = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email.trim()).first();
        if (existing) return json({ error: 'An account with this email already exists.' }, 409);

        const userId = crypto.randomUUID();
        const passwordHash = await hashPassword(password);
        const name = (display_name || email.split('@')[0]).trim();

        await env.DB.batch([
          env.DB.prepare(`INSERT INTO users (id, email, display_name, password_hash) VALUES (?, ?, ?, ?)`).bind(
            userId, email.trim(), name, passwordHash
          ),
          env.DB.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).bind(userId),
          env.DB.prepare(`INSERT INTO image_categories (id, user_id, name) VALUES (?, ?, 'general')`).bind(
            crypto.randomUUID(), userId
          ),
          env.DB.prepare(`INSERT INTO image_categories (id, user_id, name) VALUES (?, ?, 'nature')`).bind(
            crypto.randomUUID(), userId
          ),
          env.DB.prepare(`INSERT INTO message_categories (id, user_id, name) VALUES (?, ?, 'Motivational')`).bind(
            crypto.randomUUID(), userId
          ),
          env.DB.prepare(`INSERT INTO message_categories (id, user_id, name) VALUES (?, ?, 'Romantic')`).bind(
            crypto.randomUUID(), userId
          ),
          env.DB.prepare(
            `INSERT INTO manifest_sync (id, user_id, manifest_type, github_file_path) VALUES (?, ?, 'images', ?)`
          ).bind(crypto.randomUUID(), userId, `users/${userId}/images.json`),
          env.DB.prepare(
            `INSERT INTO manifest_sync (id, user_id, manifest_type, github_file_path) VALUES (?, ?, 'messages', ?)`
          ).bind(crypto.randomUUID(), userId, `users/${userId}/messages.json`),
        ]);

        try {
          await provisionUserManifests(userId, env);
        } catch (ghErr) {
          console.error('Initial GitHub provision failed:', ghErr.message);
        }

        const { rawToken } = await createSession(env, userId, request);
        return json(
          { user: { id: userId, email: email.trim(), display_name: name } },
          201,
          { 'Set-Cookie': buildSessionCookie(rawToken) }
        );
      }

      if (path === '/api/auth/login' && method === 'POST') {
        const { email, password } = await request.json();
        if (!email || !password) return json({ error: 'Email and password are required.' }, 400);

        const user = await env.DB.prepare(
          `SELECT id, email, display_name, password_hash FROM users WHERE email = ?`
        ).bind(email.trim()).first();

        if (!user || !(await verifyPassword(password, user.password_hash))) {
          return json({ error: 'Invalid email or password.' }, 401);
        }

        const { rawToken } = await createSession(env, user.id, request);
        return json(
          { user: { id: user.id, email: user.email, display_name: user.display_name } },
          200,
          { 'Set-Cookie': buildSessionCookie(rawToken) }
        );
      }

      if (path === '/api/auth/forgot-password' && method === 'POST') {
        const { email } = await request.json();
        if (!email) return json({ error: 'Email is required.' }, 400);

        const user = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email.trim()).first();
        if (user) {
          const rawReset = generateToken(32);
          const tokenHash = await sha256Hex(rawReset);
          const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
          await env.DB.prepare(
            `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`
          ).bind(crypto.randomUUID(), user.id, tokenHash, expiresAt).run();
          console.log(`Password reset token created for user ${user.id}`);
        }
        return json({ ok: true, message: 'If that account exists, a password reset link has been sent.' });
      }

      if (path === '/api/auth/reset-password' && method === 'POST') {
        const { token, new_password } = await request.json();
        if (!token || !new_password || new_password.length < 8) {
          return json({ error: 'Valid reset token and new password (min 8 characters) required.' }, 400);
        }

        const tokenHash = await sha256Hex(token);
        const row = await env.DB.prepare(
          `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?`
        ).bind(tokenHash).first();

        if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
          return json({ error: 'Invalid or expired reset token.' }, 400);
        }

        const newHash = await hashPassword(new_password);
        const now = new Date().toISOString();

        await env.DB.batch([
          env.DB.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).bind(newHash, now, row.user_id),
          env.DB.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).bind(now, row.id),
          env.DB.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).bind(now, row.user_id),
        ]);

        return json({ ok: true, message: 'Password updated. Please sign in again.' }, 200, {
          'Set-Cookie': buildClearSessionCookie(),
        });
      }

      // PROTECTED ROUTES
      const user = await getAuthenticatedUser(request, env);
      if (!user) return json({ error: 'Unauthorized' }, 401);

      if (path === '/api/auth/me' && method === 'GET') {
        return json({ user: { id: user.id, email: user.email, display_name: user.display_name } });
      }

      if (path === '/api/auth/logout' && method === 'POST') {
        await env.DB.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?`)
          .bind(new Date().toISOString(), user.session_id, user.id).run();
        return json({ ok: true }, 200, { 'Set-Cookie': buildClearSessionCookie() });
      }

      if (path === '/api/bootstrap' && method === 'GET') {
        const [settings, imgCats, msgCats, images, messages, syncMeta] = await Promise.all([
          env.DB.prepare(`SELECT * FROM user_settings WHERE user_id = ?`).bind(user.id).first(),
          env.DB.prepare(`SELECT * FROM image_categories WHERE user_id = ? ORDER BY name ASC`).bind(user.id).all(),
          env.DB.prepare(`SELECT * FROM message_categories WHERE user_id = ? ORDER BY name ASC`).bind(user.id).all(),
          env.DB.prepare(`SELECT * FROM images WHERE user_id = ? ORDER BY image_id ASC`).bind(user.id).all(),
          env.DB.prepare(`SELECT * FROM messages WHERE user_id = ? ORDER BY message_id ASC`).bind(user.id).all(),
          env.DB.prepare(`SELECT * FROM manifest_sync WHERE user_id = ?`).bind(user.id).all(),
        ]);

        return json({
          user: { id: user.id, email: user.email, display_name: user.display_name },
          settings,
          imageCategories: imgCats.results,
          messageCategories: msgCats.results,
          images: images.results,
          messages: messages.results,
          syncMeta: syncMeta.results,
        });
      }

      if (path === '/api/images' && method === 'POST') {
        const { image_id, cloudinary_url, category } = await request.json();
        if (!image_id || !cloudinary_url || !category) {
          return json({ error: 'image_id, cloudinary_url, and category are required.' }, 400);
        }
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO images (id, user_id, image_id, cloudinary_url, category) VALUES (?, ?, ?, ?, ?)`
        ).bind(id, user.id, image_id, cloudinary_url, category).run();
        return json({ id, image_id, cloudinary_url, category }, 201);
      }

      if (path.startsWith('/api/images/') && method === 'PATCH') {
        const id = path.split('/').pop();
        const { cloudinary_url, category } = await request.json();
        const res = await env.DB.prepare(
          `UPDATE images SET cloudinary_url = COALESCE(?, cloudinary_url), category = COALESCE(?, category), updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).bind(cloudinary_url ?? null, category ?? null, new Date().toISOString(), id, user.id).run();
        if (!res.meta.changes) return json({ error: 'Image not found' }, 404);
        return json({ ok: true });
      }

      if (path.startsWith('/api/images/') && method === 'DELETE') {
        const id = path.split('/').pop();
        await env.DB.prepare(`DELETE FROM images WHERE id = ? AND user_id = ?`).bind(id, user.id).run();
        return json({ ok: true });
      }

      if (path === '/api/messages' && method === 'POST') {
        const { message_id, text, category } = await request.json();
        if (!message_id || !text || !category) {
          return json({ error: 'message_id, text, and category are required.' }, 400);
        }
        const id = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO messages (id, user_id, message_id, text, category) VALUES (?, ?, ?, ?, ?)`
        ).bind(id, user.id, message_id, text, category).run();
        return json({ id, message_id, text, category }, 201);
      }

      if (path.startsWith('/api/messages/') && method === 'PATCH') {
        const id = path.split('/').pop();
        const { text, category } = await request.json();
        const res = await env.DB.prepare(
          `UPDATE messages SET text = COALESCE(?, text), category = COALESCE(?, category), updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).bind(text ?? null, category ?? null, new Date().toISOString(), id, user.id).run();
        if (!res.meta.changes) return json({ error: 'Message not found' }, 404);
        return json({ ok: true });
      }

      if (path.startsWith('/api/messages/') && method === 'DELETE') {
        const id = path.split('/').pop();
        await env.DB.prepare(`DELETE FROM messages WHERE id = ? AND user_id = ?`).bind(id, user.id).run();
        return json({ ok: true });
      }

      if (path === '/api/categories' && method === 'POST') {
        const { type, name } = await request.json();
        const table = type === 'messages' ? 'message_categories' : 'image_categories';
        const id = crypto.randomUUID();
        await env.DB.prepare(`INSERT INTO ${table} (id, user_id, name) VALUES (?, ?, ?)`).bind(id, user.id, name.trim()).run();
        return json({ id, name: name.trim() }, 201);
      }

      if (path === '/api/categories/rename' && method === 'PATCH') {
        const { type, old_name, new_name } = await request.json();
        const catTable = type === 'messages' ? 'message_categories' : 'image_categories';
        const entryTable = type === 'messages' ? 'messages' : 'images';
        await env.DB.batch([
          env.DB.prepare(`UPDATE ${catTable} SET name = ? WHERE user_id = ? AND name = ?`).bind(new_name, user.id, old_name),
          env.DB.prepare(`UPDATE ${entryTable} SET category = ?, updated_at = ? WHERE user_id = ? AND category = ?`).bind(
            new_name, new Date().toISOString(), user.id, old_name
          ),
        ]);
        return json({ ok: true });
      }

      if (path === '/api/categories/delete' && method === 'POST') {
        const { type, name, move_to } = await request.json();
        if (!move_to || move_to === name) {
          return json({ error: 'A target category (move_to) is required to safely reassign entries.' }, 400);
        }
        const catTable = type === 'messages' ? 'message_categories' : 'image_categories';
        const entryTable = type === 'messages' ? 'messages' : 'images';
        await env.DB.batch([
          env.DB.prepare(`UPDATE ${entryTable} SET category = ?, updated_at = ? WHERE user_id = ? AND category = ?`).bind(
            move_to, new Date().toISOString(), user.id, name
          ),
          env.DB.prepare(`DELETE FROM ${catTable} WHERE user_id = ? AND name = ?`).bind(user.id, name),
        ]);
        return json({ ok: true });
      }

      if (path === '/api/settings' && method === 'PATCH') {
        const { public_publishing_enabled, auto_sync_enabled, theme } = await request.json();
        await env.DB.prepare(
          `UPDATE user_settings
           SET public_publishing_enabled = COALESCE(?, public_publishing_enabled),
               auto_sync_enabled = COALESCE(?, auto_sync_enabled),
               theme = COALESCE(?, theme),
               updated_at = ?
           WHERE user_id = ?`
        ).bind(
          public_publishing_enabled === undefined ? null : public_publishing_enabled ? 1 : 0,
          auto_sync_enabled === undefined ? null : auto_sync_enabled ? 1 : 0,
          theme ?? null,
          new Date().toISOString(),
          user.id
        ).run();

        if (public_publishing_enabled !== undefined) await rebuildIndexJson(env);
        return json({ ok: true });
      }

      if (path === '/api/sync' && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const result = await syncUserManifests(user.id, body.type || 'all', env);
        return json(result);
      }

      return json({ error: 'Not Found' }, 404);
    } catch (err) {
      return json({ error: err.message || 'Internal Server Error' }, err.status || 500);
    }
  },
};
