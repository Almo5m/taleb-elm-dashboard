// يطابق اللوحة على sql/supabase_leaderboard_moderation.sql: أسماء الدوال والباراميترات والأعمدة وتصميم السياسة.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LEADERBOARD_RPC, buildExcludeParams, buildIncludeParams } from '../../src/lib/leaderboardModeration.js';

const sql = readFileSync(new URL('../../sql/supabase_leaderboard_moderation.sql', import.meta.url), 'utf8');
const code = sql.replace(/--.*$/gm, ''); // من غير التعليقات

function sqlParams(fn) {
  const m = code.match(new RegExp(`create or replace function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*returns`));
  assert.ok(m, `الدالة ${fn} مش موجودة`);
  return m[1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
}

function sqlColumns(table) {
  const m = code.match(new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  assert.ok(m, `الجدول ${table} مش موجود`);
  return m[1].split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w) && !['primary', 'unique', 'check'].includes(w));
}

test('باراميترات دوال الإخفاء مطابقة بالحرف', () => {
  assert.deepEqual(Object.keys(buildExcludeParams('u', 'س')).sort(), sqlParams(LEADERBOARD_RPC.exclude).sort());
  assert.deepEqual(Object.keys(buildIncludeParams('u')).sort(), sqlParams(LEADERBOARD_RPC.include).sort());
});

test('أعمدة جدول الإخفاء والسجل اليومي اللي اللوحة بتقراها', () => {
  for (const col of ['user_id', 'reason', 'created_at']) assert.ok(sqlColumns('leaderboard_exclusions').includes(col), col);
  for (const col of ['user_id', 'day', 'total_study_hours', 'hours_before', 'prev_synced_at', 'updated_at']) assert.ok(sqlColumns('user_stats_history').includes(col), col);
});

test('سياسة القراءة: نفس الاسم الحالي، وبتستخدم دالة security definer مش subquery مباشر', () => {
  const policy = code.match(/create policy "Everyone can view leaderboard stats"[\s\S]*?;/)[0];
  assert.ok(policy.includes('on public.user_stats for select to authenticated'));
  assert.ok(policy.includes('public._leaderboard_excluded(user_id)'));
  assert.ok(!/leaderboard_exclusions/.test(policy), 'subquery مباشر على جدول عليه RLS هيشوف صفر صفوف عند الطالب'); // السبب في تعليق الملف
  assert.ok(policy.includes('user_id = auth.uid()'), 'الطالب لازم يشوف صفه هو');
  assert.ok(policy.includes('public.is_admin()'));
  const fn = code.match(/create or replace function public\._leaderboard_excluded[\s\S]*?\$\$;/)[0];
  assert.ok(fn.includes('security definer'));
  assert.ok(/set search_path = public/.test(fn));
  // مفيش سياسات كتابة على جدول الإخفاء: الكتابة بالدوال
  assert.ok(!/create policy[^;]*leaderboard_exclusions[^;]*for (insert|update|delete|all)/i.test(code));
});

test('الدوال الإدارية بتتأكد إنها أدمن، والسجل اليومي AFTER trigger مابيمنعش المزامنة', () => {
  for (const fn of [LEADERBOARD_RPC.exclude, LEADERBOARD_RPC.include]) {
    const body = code.match(new RegExp(`create or replace function public\\.${fn}[\\s\\S]*?\\$\\$;`))[0];
    assert.ok(body.includes('if not public.is_admin()'), fn);
    assert.ok(body.includes('security definer'), fn);
  }
  assert.ok(/create trigger user_stats_history_trg after insert or update on public\.user_stats/.test(code));
  const snap = code.match(/create or replace function public\.user_stats_history_snap[\s\S]*?\$\$;/)[0];
  assert.ok(snap.includes('exception when others then'));
  assert.ok(snap.includes('return null'));
  assert.ok(/tg_op = 'UPDATE' then OLD\.total_study_hours/.test(snap)); // AFTER: OLD متاح حتى مع الـupsert
});
