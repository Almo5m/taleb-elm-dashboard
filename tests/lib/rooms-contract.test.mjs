// يطابق استدعاءات الواجهة على ملف الـSQL نفسه (sql/supabase_rooms_v1.sql): أسماء الدوال والباراميترات والأعمدة.
// PostgREST بيرفض الاستدعاء لو اسم باراميتر واحد مختلف (PGRST202)، فالاختبار ده بيمسك الغلط قبل النشر.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ROOMS_RPC, buildApproveParams, buildConfirmPaymentParams, buildCreatePublicParams, buildReissueParams, buildRejectParams,
  buildSetStatusParams, normalizeCodeRow, normalizeMember, normalizeOverviewRow, normalizePayment,
} from '../../src/lib/rooms.js';

// v1 ثم v1b: v1b بيعيد تعريف دوال (زي admin_create_public_room) فالتعريف الأخير هو اللي شغّال على السيرفر
const read = (name) => readFileSync(new URL(`../../sql/${name}`, import.meta.url), 'utf8');
const sql = `${read('supabase_rooms_v1.sql')}\n${read('supabase_rooms_v1b_catalog.sql')}`;

/** أسماء باراميترات الدالة من تعريفها في الـSQL */
function sqlParams(fn) {
  const all = [...sql.matchAll(new RegExp(`create or replace function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*(?:returns|\\n)`, 'g'))];
  assert.ok(all.length, `الدالة ${fn} مش موجودة في الـSQL`);
  const m = all[all.length - 1];
  return m[1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
}

/** أعمدة جدول من تعريفه في الـSQL */
function sqlColumns(table) {
  const m = sql.match(new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  assert.ok(m, `الجدول ${table} مش موجود في الـSQL`);
  return m[1].split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w) && !['primary', 'unique', 'check'].includes(w));
}

test('v1b: رد تأكيد الدفع فيه payer_joined، والتوقيع القديم لإنشاء غرفة عامة اتشال', () => {
  assert.ok(sql.includes("'payer_joined', payer_joined"));
  assert.ok(sql.includes('drop function if exists public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric);'));
  assert.ok(sqlParams(ROOMS_RPC.createPublic).includes('p_seat_price'));
});

test('أسماء الدوال موجودة في الـSQL', () => {
  for (const fn of Object.values(ROOMS_RPC)) assert.ok(sql.includes(`function public.${fn}(`), fn);
});

test('كل باراميتر بنبعته موجود في تعريف الدالة بنفس الاسم', () => {
  const calls = {
    [ROOMS_RPC.review]: [
      buildApproveParams('r', { total_price: 1, capacity: 2, duration_type: 'fixed', period_days: 1, ends_on: null }),
      buildRejectParams('r', 'سبب'),
    ],
    [ROOMS_RPC.createPublic]: [buildCreatePublicParams({})],
    [ROOMS_RPC.confirmPayment]: [buildConfirmPaymentParams({})],
    [ROOMS_RPC.reissueCode]: [buildReissueParams('id')],
    [ROOMS_RPC.setStatus]: [buildSetStatusParams('r', 'closed')],
  };
  for (const [fn, variants] of Object.entries(calls)) {
    const declared = sqlParams(fn);
    for (const params of variants) {
      for (const key of Object.keys(params)) assert.ok(declared.includes(key), `${fn}: الباراميتر ${key} مش في الـSQL (${declared.join(', ')})`);
    }
  }
});

test('الباراميترات اللي مفيش لها قيمة افتراضية في الـSQL بتتبعت دايمًا', () => {
  // admin_create_public_room مفيهاش defaults. admin_confirm_payment: أول ٤ إجبارية. admin_review: أول ٢ إجبارية.
  assert.deepEqual(Object.keys(buildCreatePublicParams({})).sort(), sqlParams(ROOMS_RPC.createPublic).sort());
  const confirm = Object.keys(buildConfirmPaymentParams({}));
  for (const required of ['p_room_id', 'p_payer_id', 'p_amount', 'p_seats']) assert.ok(confirm.includes(required), required);
  for (const params of [buildApproveParams('r', { ends_on: null }), buildRejectParams('r', 'x')]) {
    assert.ok('p_room_id' in params && 'p_approve' in params);
  }
});

test('أعمدة الجداول والنظرة العامة اللي بنقراها موجودة في الـSQL', () => {
  const need = {
    room_members: ['room_id', 'user_id', 'role', 'status', 'joined_at'],
    room_payments: ['id', 'room_id', 'payer_id', 'amount', 'seats_count', 'external_ref', 'note', 'confirmed_by', 'confirmed_at', 'provider', 'status'],
    room_invite_codes: ['id', 'room_id', 'code', 'issued_to', 'used_by', 'used_at', 'revoked_at'],
    room_code_attempts: ['user_id', 'success', 'attempted_at'],
    rooms: ['id', 'kind', 'name', 'requested_purpose', 'capacity', 'payment_scheme', 'owner_id', 'created_at', 'status'],
  };
  for (const [table, cols] of Object.entries(need)) {
    const declared = sqlColumns(table);
    for (const col of cols) assert.ok(declared.includes(col), `${table}.${col} مش في الـSQL`);
  }
  const overview = sql.match(/function public\.admin_rooms_overview\(\)\s*returns table \(([\s\S]*?)\)\s*language/);
  assert.ok(overview);
  const returned = overview[1].split(',').map((c) => c.trim().split(/\s+/)[0]);
  for (const col of ['id', 'kind', 'name', 'status', 'audience', 'capacity', 'min_members', 'price_total', 'owner_id', 'owner_name', 'active_members', 'seats_paid', 'seats_total', 'ends_at', 'created_at']) {
    assert.ok(returned.includes(col), `admin_rooms_overview.${col}`);
  }
});

test('v1b: عمود rooms.seat_price موجود (بنقراه من جدول rooms مش من النظرة العامة)', () => {
  assert.ok(sql.includes('add column if not exists seat_price'));
  const overview = sql.match(/function public\.admin_rooms_overview\(\)\s*returns table \(([\s\S]*?)\)\s*language/)[1];
  assert.ok(!overview.includes('seat_price'), 'seat_price دخل النظرة العامة: الواجهة لازم تقراه منها');
});

test('المطبِّعات بتقرا نفس أسماء الأعمدة اللي في الـSQL (مفيش اسم مخترع)', () => {
  const row = (cols) => Object.fromEntries(cols.map((c) => [c, `v_${c}`]));
  const payment = normalizePayment(row(sqlColumns('room_payments')));
  assert.equal(payment.seats, 'v_seats_count');
  assert.equal(payment.reference, 'v_external_ref');
  const code = normalizeCodeRow(row(sqlColumns('room_invite_codes')));
  assert.equal(code.revokedAt, 'v_revoked_at');
  const member = normalizeMember(row(sqlColumns('room_members')));
  assert.equal(member.joinedAt, 'v_joined_at');
  const ov = normalizeOverviewRow({ seats_paid: 1, seats_total: 4, owner_name: 'x', audience: 'mixed' });
  assert.equal(ov.availableSeats, 3);
});
