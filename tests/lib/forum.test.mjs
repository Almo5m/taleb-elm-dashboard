import test from 'node:test';
import assert from 'node:assert/strict';
import { avatarColumnOf, buildReplyFeed, clearQuotesOf, excerpt, formatCairoDateTime, replyQuote, uniqueValues } from '../../src/lib/forum.js';

test('عمود صورة الكاتب: بيتكشف من الصف نفسه', () => {
  assert.equal(avatarColumnOf({ id: 1, author_id: 'u', author_name: 'x', author_avatar_url: 'https://a/b.png' }), 'author_avatar_url');
  assert.equal(avatarColumnOf({ id: 1, avatar_url: 'x', author_photo: 'y' }), 'author_photo'); // الأولوية لـ author
  assert.equal(avatarColumnOf({ id: 1, avatar_url: 'x' }), 'avatar_url');
  assert.equal(avatarColumnOf({ id: 1, body: 'نص' }), null);
  assert.equal(avatarColumnOf(null), null);
  assert.equal(avatarColumnOf('x'), null);
});

test('القيم الفريدة', () => {
  assert.deepEqual(uniqueValues([{ a: 1 }, { a: 1 }, { a: null }, { a: 2 }, {}], 'a'), [1, 2]);
  assert.deepEqual(uniqueValues(null, 'a'), []);
});

test('فيد الردود: بيربط الرد بالسؤال وصاحبه ودور المُجيب', () => {
  const feed = buildReplyFeed(
    [{ id: 'r1', thread_id: 't1', author_id: 'a1', author_name: 'معاذ', body: 'تمام', created_at: '2026-11-19T10:00:00Z' },
     { id: 'r2', thread_id: 'gone', author_id: null, author_name: null, body: null, created_at: null }],
    [{ id: 't1', title: 'سؤال', author_name: 'أحمد', author_id: 's1' }],
    { a1: 'admin' },
  );
  assert.deepEqual(feed[0], { id: 'r1', threadId: 't1', threadTitle: 'سؤال', askerName: 'أحمد', askerId: 's1', authorId: 'a1', authorName: 'معاذ', role: 'admin', body: 'تمام', createdAt: '2026-11-19T10:00:00Z' });
  assert.equal(feed[1].threadTitle, null); // السؤال اتمسح
  assert.equal(feed[1].authorName, 'مستخدم');
  assert.equal(feed[1].role, null);
  assert.deepEqual(buildReplyFeed(null, null, null), []);
});

test('وقت القاهرة', () => {
  assert.equal(formatCairoDateTime(null), '—');
  assert.equal(formatCairoDateTime('x'), '—');
  assert.match(formatCairoDateTime('2026-11-19T13:18:04Z'), /٣:١٨|3:18/); // ١٥:١٨ بالقاهرة
});

test('الاقتباس: مقتطف، وسياق الرد، وتفضية الاقتباس بعد المسح', () => {
  assert.equal(excerpt('  سطر١\n\nسطر٢   '), 'سطر١ سطر٢');
  assert.equal(excerpt(''), '');
  assert.equal(excerpt(null), '');
  assert.equal(Array.from(excerpt('أ'.repeat(200), 80)).length, 81);
  assert.ok(excerpt('أ'.repeat(200), 80).endsWith('…'));
  assert.ok(!excerpt('😀'.repeat(200), 10).includes('\uFFFD'), 'القص مش بيكسر الإيموجي');

  const replies = [
    { id: 1, author_name: 'منى', body: 'جرّب تحل بالتحليل' },
    { id: 2, author_name: 'أحمد', body: 'شكرًا', reply_to_id: 1 },
    { id: 3, author_name: null, body: 'تمام', reply_to_id: 99 },
    { id: 4, author_name: 'سارة', body: 'رد عادي' },
  ];
  assert.deepEqual(replyQuote(replies[1], replies), { author: 'منى', excerpt: 'جرّب تحل بالتحليل' });
  assert.equal(replyQuote(replies[2], replies), null, 'الرد المقتبس مش موجود');
  assert.equal(replyQuote(replies[3], replies), null, 'رد عادي');
  assert.equal(replyQuote(null, replies), null);
  assert.equal(replyQuote(replies[1], null), null);
  assert.equal(replyQuote({ reply_to_id: 5 }, [{ id: 5, author_name: null, body: 'x' }]).author, 'مستخدم');

  const after = clearQuotesOf(replies, 1);
  assert.deepEqual(after.map((r) => r.id), [2, 3, 4]);
  assert.equal(after[0].reply_to_id, null, 'اقتباس المحذوف اتفضّى');
  assert.equal(after[1].reply_to_id, 99, 'اقتباس تاني متأثرش');
  assert.deepEqual(clearQuotesOf(null, 1), []);
});
