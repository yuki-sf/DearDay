function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function githubRequest(path, method = 'GET', body = null, env) {
  const apiUrl = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${path}`;
  const res = await fetch(method === 'GET' ? `${apiUrl}?ref=${env.GITHUB_BRANCH}` : apiUrl, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ManifestManager-CloudflareWorker',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) {
    const errData = await res.json().catch(() => ({ message: res.statusText }));
    const err = new Error(`GitHub API error (${res.status}): ${errData.message}`);
    err.status = res.status === 409 ? 409 : 502;
    throw err;
  }
  return res.json();
}

export async function upsertGithubFile(path, contentObj, commitMessage, env) {
  const existing = await githubRequest(path, 'GET', null, env);
  const payload = {
    message: commitMessage,
    content: toBase64(JSON.stringify(contentObj, null, 2) + '\n'),
    branch: env.GITHUB_BRANCH,
    ...(existing?.sha ? { sha: existing.sha } : {}),
  };
  const result = await githubRequest(path, 'PUT', payload, env);
  return result.content.sha;
}

export async function provisionUserManifests(userId, env) {
  const imagesPath = `users/${userId}/images.json`;
  const messagesPath = `users/${userId}/messages.json`;

  const imgSha = await upsertGithubFile(imagesPath, { images: [] }, `init: images manifest for ${userId}`, env);
  const msgSha = await upsertGithubFile(messagesPath, { messages: [] }, `init: messages manifest for ${userId}`, env);
  const now = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE manifest_sync SET github_file_sha = ?, sync_status = 'synced', last_synced_at = ?, last_error = NULL
       WHERE user_id = ? AND manifest_type = 'images'`
    ).bind(imgSha, now, userId),
    env.DB.prepare(
      `UPDATE manifest_sync SET github_file_sha = ?, sync_status = 'synced', last_synced_at = ?, last_error = NULL
       WHERE user_id = ? AND manifest_type = 'messages'`
    ).bind(msgSha, now, userId),
  ]);

  await rebuildIndexJson(env);
  return { ok: true, imagesPath, messagesPath };
}

export async function syncUserManifests(userId, targetType, env) {
  const types = targetType === 'all' ? ['images', 'messages'] : [targetType];
  const results = {};

  for (const type of types) {
    const filePath = `users/${userId}/${type}.json`;
    try {
      let payload;
      if (type === 'images') {
        const { results: rows } = await env.DB.prepare(
          `SELECT image_id, cloudinary_url, category FROM images WHERE user_id = ? ORDER BY image_id ASC`
        )
          .bind(userId)
          .all();
        payload = {
          images: rows.map((r) => ({ id: r.image_id, url: r.cloudinary_url, category: r.category })),
        };
      } else {
        const { results: rows } = await env.DB.prepare(
          `SELECT message_id, text, category FROM messages WHERE user_id = ? ORDER BY message_id ASC`
        )
          .bind(userId)
          .all();
        payload = {
          messages: rows.map((r) => ({ id: r.message_id, text: r.text, category: r.category })),
        };
      }

      const newSha = await upsertGithubFile(filePath, payload, `sync(${type}): update for ${userId}`, env);
      const syncedAt = new Date().toISOString();

      await env.DB.prepare(
        `UPDATE manifest_sync SET github_file_sha = ?, sync_status = 'synced', last_synced_at = ?, last_error = NULL
         WHERE user_id = ? AND manifest_type = ?`
      )
        .bind(newSha, syncedAt, userId, type)
        .run();

      results[type] = { ok: true, sha: newSha, last_synced_at: syncedAt };
    } catch (err) {
      await env.DB.prepare(
        `UPDATE manifest_sync SET sync_status = 'failed', last_error = ?
         WHERE user_id = ? AND manifest_type = ?`
      )
        .bind(err.message, userId, type)
        .run();
      results[type] = { ok: false, error: err.message };
    }
  }

  return { ok: Object.values(results).every((r) => r.ok), results };
}

export async function rebuildIndexJson(env) {
  const { results } = await env.DB.prepare(
    `SELECT user_id FROM user_settings WHERE public_publishing_enabled = 1 ORDER BY user_id ASC`
  ).all();

  const indexData = {
    users: results.map((s) => ({
      id: s.user_id,
      images: `/users/${s.user_id}/images.json`,
      messages: `/users/${s.user_id}/messages.json`,
    })),
  };

  await upsertGithubFile('index.json', indexData, 'chore: rebuild public index.json', env);
}
