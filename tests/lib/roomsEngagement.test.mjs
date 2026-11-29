import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGAGEMENT_RPC, buildCreateChallengeParams, buildDecideCapacityParams, buildDeleteChallengeParams, buildUpdateChallengeParams, canEditChallenge,
  capacityStatusLabel, challengePercent, challengeStatusInfo, challengeToForm, emptyChallengeForm, filterRatingsByKind, focusStats, formatAvg,
  latestBadges, needsImprovementRooms, normalizeChallenges, normalizeRatingRow, suggestedTotalPrice, topRatedRooms, validateCapacityDecision,
  validateChallengeForm,
} from '../../src/lib/roomsEngagement.js';

const NOW = Date.parse('2026-11-26T10:00:00Z');

test('السعر المقترح بعد زيادة السعة', () => {
  assert.equal(suggestedTotalPrice(50, 8), 400);
  assert.equal(suggestedTotalPrice('33.33', 3), 99.99);
  assert.equal(suggestedTotalPrice('0', 10), 0);
  for (const bad of [[null, 8], [undefined, 8], ['', 8], ['x', 8], [50, 0], [50, 2.5], [50, 'x']]) assert.equal(suggestedTotalPrice(...bad), null, JSON.stringify(bad));
});

test('قرار طلب السعة: الموافقة بسعر أو من غيره، والرفض من غير سعر', () => {
  assert.deepEqual(validateCapacityDecision({ approve: true, price: '400.50', note: ' تمام ' }).values, { approve: true, new_price_total: 400.5, note: 'تمام' });
  assert.equal(validateCapacityDecision({ approve: true, price: '', note: '' }).values.new_price_total, null); // السيرفر يحسبه
  assert.equal(validateCapacityDecision({ approve: true, price: '0', note: '' }).values.new_price_total, 0);
  assert.equal(validateCapacityDecision({ approve: false, price: '999', note: 'لأ' }).values.new_price_total, null); // الرفض مفيهوش سعر
  for (const p of ['-1', 'x', '5.555']) assert.match(validateCapacityDecision({ approve: true, price: p }).error, /السعر/, p);
  assert.match(validateCapacityDecision({ approve: true, price: '', note: 'x'.repeat(501) }).error, /500/);
  assert.equal(capacityStatusLabel('approved'), 'اتوافق');
  assert.deepEqual(buildDecideCapacityParams('q', { approve: true, new_price_total: 400, note: null }), { p_request_id: 'q', p_approve: true, p_new_price_total: 400, p_note: null });
});

const rating = (o) => normalizeRatingRow({ room_id: o.id, name: o.id, kind: o.kind || 'public', ratings_count: o.n, avg_overall: o.overall, avg_owner_organization: o.owner ?? null });

test('تقييمات: التطبيع والمتوسطات', () => {
  const r = normalizeRatingRow({ room_id: 'r', name: 'أ', kind: 'public', ratings_count: '5', avg_usefulness: '4.25', avg_owner_organization: null, avg_content_quality: 3, avg_overall: '4.5' });
  assert.deepEqual(r, { roomId: 'r', name: 'أ', kind: 'public', count: 5, usefulness: 4.25, ownerOrganization: null, contentQuality: 3, overall: 4.5 });
  assert.equal(normalizeRatingRow({}).count, 0);
  assert.equal(formatAvg(4.25), '4.3');
  assert.equal(formatAvg(4), '4.0');
  assert.equal(formatAvg(null), '—');
});

test('تقييمات: الأنجح والمحتاجة تحسين بحد أدنى ٣ تقييمات', () => {
  const rows = [rating({ id: 'a', n: 10, overall: 4.8 }), rating({ id: 'b', n: 1, overall: 5 }), rating({ id: 'c', n: 3, overall: 2.1 }), rating({ id: 'd', n: 6, overall: 3.5 }), rating({ id: 'e', n: 9, overall: null })];
  assert.deepEqual(topRatedRooms(rows).map((r) => r.roomId), ['a', 'd', 'c']); // b بتقييم واحد مستبعدة، e من غير تقييم
  assert.deepEqual(needsImprovementRooms(rows).map((r) => r.roomId), ['c', 'd', 'a']);
  assert.deepEqual(topRatedRooms(rows, 1).map((r) => r.roomId)[0], 'b'); // الحد الأدنى بيتغيّر
  assert.deepEqual(topRatedRooms(rows).length, 3);
  assert.deepEqual(rows.map((r) => r.roomId), ['a', 'b', 'c', 'd', 'e']); // الأصل مابيتغيّرش
});

test('تقييمات: فلتر النوع', () => {
  const rows = [rating({ id: 'a', n: 3, overall: 4, kind: 'public' }), rating({ id: 'b', n: 3, overall: 4, kind: 'private' })];
  assert.equal(filterRatingsByKind(rows, 'all').length, 2);
  assert.deepEqual(filterRatingsByKind(rows, 'private').map((r) => r.roomId), ['b']);
});

const goodChallenge = { ...emptyChallengeForm(), title: 'تحدي المحاضرات', unit: 'محاضرة', target: '100', ends_at: '2026-12-31T20:00' };

test('تحدي: الحالة السليمة (البداية فاضية = دلوقتي)', () => {
  const { error, values } = validateChallengeForm(goodChallenge, { now: NOW });
  assert.equal(error, null);
  assert.deepEqual(values, { title: 'تحدي المحاضرات', description: null, unit: 'محاضرة', target: 100, ends_at: '2026-12-31T18:00:00.000Z', starts_at: null });
  const withStart = validateChallengeForm({ ...goodChallenge, starts_at: '2026-12-01T10:00' }, { now: NOW });
  assert.equal(withStart.values.starts_at, '2026-12-01T08:00:00.000Z');
  assert.equal('starts_at' in validateChallengeForm(goodChallenge, { withStart: false, now: NOW }).values, false); // التعديل من غير بداية
});

test('تحدي: كل حد بيترفض', () => {
  const bad = (patch, opts) => validateChallengeForm({ ...goodChallenge, ...patch }, { now: NOW, ...opts }).error;
  for (const t of ['', 'x']) assert.match(bad({ title: t }), /2 لـ 100/, t);
  assert.match(bad({ title: 'x'.repeat(101) }), /2 لـ 100/);
  assert.match(bad({ unit: '' }), /وحدة/);
  assert.match(bad({ unit: 'x'.repeat(21) }), /20/);
  assert.equal(bad({ unit: 'x'.repeat(20) }), null);
  for (const t of ['', '0', '1.5', 'x', '100001']) assert.match(bad({ target: t }), /الهدف/, t);
  assert.equal(bad({ target: '100000' }), null);
  assert.equal(bad({ target: '1' }), null);
  assert.match(bad({ ends_at: '' }), /نهاية/);
  assert.match(bad({ ends_at: 'x' }), /مش صحيح/);
  assert.match(bad({ ends_at: '2026-11-26T11:00' }), /المستقبل/); // 09:00Z قبل الدلوقتي
  assert.match(bad({ starts_at: 'x' }), /البداية/);
  assert.match(bad({ starts_at: '2027-01-01T10:00' }), /بعد البداية/); // النهاية قبل البداية
  assert.equal(bad({ starts_at: '2027-01-01T10:00' }, { withStart: false }), null); // التعديل بيتجاهل البداية
});

test('تحدي: باراميترات التحديات بالأسماء من الـTODO', () => {
  const v = { title: 't', description: null, unit: 'u', target: 5, starts_at: null, ends_at: 'e' };
  assert.deepEqual(Object.keys(buildCreateChallengeParams('r', v)), ['p_room_id', 'p_title', 'p_description', 'p_unit', 'p_target', 'p_starts_at', 'p_ends_at']);
  assert.deepEqual(Object.keys(buildUpdateChallengeParams('c', v)), ['p_challenge_id', 'p_title', 'p_description', 'p_unit', 'p_target', 'p_ends_at']);
  assert.deepEqual(buildDeleteChallengeParams('c'), { p_challenge_id: 'c' });
  assert.equal(ENGAGEMENT_RPC.challengesOverview, 'room_challenges_overview');
});

test('تحدي: رد القراءة، النسبة، وترتيب المساهمين بيفضل أبجدي', () => {
  const list = normalizeChallenges([{ id: 'c1', title: 'ت', unit: 'م', target: 50, total: 20, status: 'active', ends_at: '2026-12-01T16:00:00Z',
    contributors: [{ user_id: 'a', name: 'أحمد', amount: 1 }, { user_id: 'b', name: 'سارة', amount: 19 }] }, null, {}]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].contributors.map((c) => c.user_id), ['a', 'b']); // مفيش ترتيب بالأكتر
  assert.equal(challengePercent(list[0]), 40);
  assert.equal(challengePercent({ total: 80, target: 50 }), 100); // مبيعدّيش ١٠٠
  assert.equal(challengePercent({ total: 5, target: 0 }), 0);
  assert.deepEqual(normalizeChallenges(null), []);
  assert.equal(normalizeChallenges([{ id: 'x' }])[0].contributors.length, 0);
});

test('تحدي: التعديل والحالات', () => {
  assert.equal(canEditChallenge({ status: 'completed' }), false);
  for (const s of ['active', 'upcoming', 'expired']) assert.equal(canEditChallenge({ status: s }), true, s);
  assert.equal(challengeStatusInfo('upcoming').label, 'قادم');
  assert.equal(new Set(['active', 'upcoming', 'completed', 'expired'].map((s) => challengeStatusInfo(s).dot)).size, 4);
  const form = challengeToForm({ title: 'ت', unit: 'م', target: 50, ends_at: '2026-12-01T16:00:00Z' });
  assert.deepEqual(form, { title: 'ت', description: '', unit: 'م', target: '50', starts_at: '', ends_at: '2026-12-01T18:00' });
});

test('جلسات التركيز: آخر ٧ أيام فقط', () => {
  const day = 24 * 3600 * 1000;
  const sessions = [
    { id: 's1', starts_at: new Date(NOW - 1 * day).toISOString() },
    { id: 's2', starts_at: new Date(NOW - 3 * day).toISOString() },
    { id: 's3', starts_at: new Date(NOW - 10 * day).toISOString() }, // خارج النافذة
  ];
  const participants = [
    { session_id: 's1', completed_at: 't' }, { session_id: 's1', completed_at: null },
    { session_id: 's2', completed_at: 't' }, { session_id: 's2', completed_at: 't' },
    { session_id: 's3', completed_at: 't' },
  ];
  assert.deepEqual(focusStats(sessions, participants, NOW), { sessions: 2, avgParticipants: 2, completionPercent: 75 });
  assert.deepEqual(focusStats([], [], NOW), { sessions: 0, avgParticipants: null, completionPercent: null });
  assert.deepEqual(focusStats(null, null, NOW), { sessions: 0, avgParticipants: null, completionPercent: null });
  assert.equal(focusStats(sessions, [], NOW).completionPercent, null); // جلسات من غير مشاركين
});

test('الشارات: الأحدث الأول وعنوان من الكتالوج', () => {
  const catalog = [{ code: 'first_task', title: 'أول إنجاز' }, { code: 'tasks_5', title: 'ملتزم' }];
  const awards = [
    { user_id: 'a', badge_code: 'tasks_5', awarded_at: '2026-11-20T10:00:00Z' },
    { user_id: 'b', badge_code: 'first_task', awarded_at: '2026-11-25T10:00:00Z' },
    { user_id: 'c', badge_code: 'new_one', awarded_at: '2026-11-22T10:00:00Z' },
  ];
  const out = latestBadges(awards, catalog);
  assert.deepEqual(out.map((b) => b.title), ['أول إنجاز', 'new_one', 'ملتزم']); // كود غير معروف بيظهر زي ما هو
  assert.equal(latestBadges(awards, catalog, 1).length, 1);
  assert.deepEqual(latestBadges(null, null), []);
});
