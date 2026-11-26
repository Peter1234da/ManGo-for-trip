import { createHash, randomUUID } from 'node:crypto';
import { createCloudStore } from './cloud-store.mjs';
import { TripError } from './trip-document.mjs';
import { sameOrigin } from './auth.mjs';

const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const clean = value => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';

// Discussion has its own records, so a vote or suggestion never changes the
// itinerary or its revision. Every access still uses the itinerary's role check.
export async function handleCollaboration(request, env, { tripId, user, token }) {
  try {
    const { trip, role } = await createCloudStore(env.DB, user, token).get(tripId);
    const items = new Map(trip.items.map(item => [item.id, item]));
    const itemFor = id => {
      const item = items.get(id);
      if (!item) throw new TripError(409, '这个安排已经变化，请刷新后选择当前行程中的安排。');
      return item;
    };
    if (!['GET', 'POST'].includes(request.method)) return json(405, { error: '不支持此讨论操作。' });

    if (request.method === 'POST') {
      if (!sameOrigin(request, env)) throw new TripError(403, '请从旅行页面提交意见。');
      if (!request.headers.get('content-type')?.startsWith('application/json')) throw new TripError(400, '请使用 JSON 请求。');
      const raw = await request.text();
      if (raw.length > 6000) throw new TripError(413, '这条意见过长，请缩短后再提交。');
      let input;
      try { input = JSON.parse(raw); } catch { throw new TripError(400, '意见格式不正确。'); }
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TripError(400, '意见格式不正确。');
      const now = new Date().toISOString();
      if (input.action === 'vote') {
        itemFor(input.itemId);
        if (typeof input.selected !== 'boolean') throw new TripError(400, '请选择赞同或取消赞同。');
        await env.DB.prepare('INSERT INTO trip_votes (trip_id, item_id, user_id, selected, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(trip_id, item_id, user_id) DO UPDATE SET selected = excluded.selected, updated_at = excluded.updated_at')
          .bind(tripId, input.itemId, user, input.selected ? 1 : 0, now).run();
      } else if (input.action === 'comment') {
        itemFor(input.itemId);
        const text = clean(input.text);
        if (!text || text.length > 800) throw new TripError(400, '请写下 1–800 字的建议。');
        const authorLabel = role === 'owner' ? '行程主人' : '同行者 ' + createHash('sha256').update(tripId + '\0' + user).digest('hex').slice(0, 6);
        await env.DB.prepare('INSERT INTO trip_comments (id, trip_id, item_id, author, author_label, content, status, trip_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(randomUUID(), tripId, input.itemId, user, authorLabel, text, 'open', trip.revision, now, now).run();
      } else if (['delete_comment', 'resolve_comment'].includes(input.action)) {
        const commentId = clean(input.commentId);
        const row = await env.DB.prepare('SELECT id, item_id, author, withdrawn_at FROM trip_comments WHERE trip_id = ? AND id = ?').bind(tripId, commentId).first();
        if (!row || row.withdrawn_at) throw new TripError(404, '这条建议已撤回或不存在。');
        itemFor(row.item_id);
        if (input.action === 'delete_comment') {
          if (row.author !== user) throw new TripError(403, '只能撤回自己的建议。');
          await env.DB.prepare('UPDATE trip_comments SET withdrawn_at = ?, updated_at = ? WHERE trip_id = ? AND id = ? AND author = ?').bind(now, now, tripId, commentId, user).run();
        } else {
          if (role !== 'owner') throw new TripError(403, '由行程主人标记建议是否已处理。');
          if (typeof input.resolved !== 'boolean') throw new TripError(400, '请选择建议处理状态。');
          await env.DB.prepare('UPDATE trip_comments SET status = ?, updated_at = ? WHERE trip_id = ? AND id = ? AND withdrawn_at IS NULL')
            .bind(input.resolved ? 'resolved' : 'open', now, tripId, commentId).run();
        }
      } else throw new TripError(400, '不支持这项讨论操作。');
    }

    const [votes, comments] = await Promise.all([
      env.DB.prepare('SELECT item_id, COUNT(*) AS count, MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine FROM trip_votes WHERE trip_id = ? AND selected = 1 GROUP BY item_id').bind(user, tripId).all(),
      env.DB.prepare('SELECT id, item_id, author, author_label, content, status, trip_revision, created_at FROM trip_comments WHERE trip_id = ? AND withdrawn_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 201').bind(tripId).all(),
    ]);
    return json(200, {
      tripId, revision: trip.revision, currentRole: role,
      items: trip.items.map(({ id, name, day, period }) => ({ id, name, day, period })),
      votes: votes.results.filter(row => items.has(row.item_id)).map(row => ({ itemId: row.item_id, count: Number(row.count), mine: Boolean(row.mine) })),
      comments: comments.results.slice(0, 200).filter(row => items.has(row.item_id)).map(row => ({
        id: row.id, itemId: row.item_id, authorLabel: row.author_label, isMine: row.author === user,
        text: row.content, status: row.status, tripRevision: row.trip_revision, createdAt: row.created_at,
      })),
      commentsTruncated: comments.results.length > 200,
    });
  } catch (error) {
    if (error instanceof TripError) return json(error.status, { error: error.message, ...error.details });
    return json(503, { error: '讨论暂时不可用，请稍后刷新。' });
  }
}
