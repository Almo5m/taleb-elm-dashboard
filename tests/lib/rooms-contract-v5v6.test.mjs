// اختبار عقد تحديثي ٤ و٥ مقابل ملفي الـSQL (supabase_rooms_v5_engagement.sql و v6_growth.sql).
// الملفين ماوصلوش وقت بناء الواجهة (الأسماء اتاخدت من نص الـTODO)، فالاختبار بيتخطى نفسه لو الملفات مش في sql/،
// وبيشتغل لوحده أول ما تتنسخ هناك. لو فشل، الأسماء في roomsEngagement.js / roomsGrowth.js هي اللي تتصلّح.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  ENGAGEMENT_RPC, buildCreateChallengeParams, buildDecideCapacityParams, buildDeleteChallengeParams, buildUpdateChallengeParams,
} from '../../src/lib/roomsEngagement.js';
import {
  GROWTH_RPC, GROWTH_SETTINGS, buildCreateTrialParams, buildGrantInvitesParams, buildSetAccessParams, buildTopStudentsParams,
} from '../../src/lib/roomsGrowth.js';
import { LIMIT_FIELDS } from '../../src/lib/rooms.js';

const path = (name) => new URL(`../../sql/${name}`, import.meta.url);
const v5 = path('supabase_rooms_v5_engagement.sql');
const v6 = path('supabase_rooms_v6_growth.sql');
const have = existsSync(v5) && existsSync(v6);
const sql = have ? `${readFileSync(v5, 'utf8')}\n${readFileSync(v6, 'utf8')}` : '';
const skip = have ? false : 'ملفات v5/v6 مش موجودة في sql/ (انسخها هناك عشان العقد يتفعّل)';

function sqlParams(fn) {
  const all = [...sql.matchAll(new RegExp(`create or replace function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*(?:returns|\\n)`, 'g'))];
  assert.ok(all.length, `الدالة ${fn} مش موجودة في الـSQL`);
  return all[all.length - 1][1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
}

function sqlColumns(table) {
  const m = sql.match(new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  assert.ok(m, `الجدول ${table} مش موجود في الـSQL`);
  return m[1].split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w) && !['primary', 'unique', 'check'].includes(w));
}

test('v5/v6: باراميترات الدوال الإدارية مطابقة بالحرف', { skip }, () => {
  const v = { title: 't', description: null, unit: 'u', target: 1, starts_at: null, ends_at: 'e' };
  const calls = {
    [ENGAGEMENT_RPC.decideCapacity]: buildDecideCapacityParams('q', { approve: true, new_price_total: null, note: null }),
    [ENGAGEMENT_RPC.createChallenge]: buildCreateChallengeParams('r', v),
    [ENGAGEMENT_RPC.updateChallenge]: buildUpdateChallengeParams('c', v),
    [ENGAGEMENT_RPC.deleteChallenge]: buildDeleteChallengeParams('c'),
    [ENGAGEMENT_RPC.challengesOverview]: { p_room_id: 'r' },
    [GROWTH_RPC.createTrial]: buildCreateTrialParams({}),
    [GROWTH_RPC.topConsistent]: buildTopStudentsParams({ days: 30, limit: 50 }),
    [GROWTH_RPC.setAccess]: buildSetAccessParams('u', true),
    [GROWTH_RPC.grantInvites]: buildGrantInvitesParams('u', 1),
  };
  for (const [fn, params] of Object.entries(calls)) assert.deepEqual(Object.keys(params).sort(), sqlParams(fn).sort(), fn);
  assert.deepEqual(sqlParams(ENGAGEMENT_RPC.ratingsSummary), []); // من غير باراميترات
});

test('v5/v6: أعمدة الجداول اللي بنقراها', { skip }, () => {
  const need = {
    room_change_requests: ['id', 'room_id', 'requested_by', 'new_capacity', 'reason', 'status', 'decision_note', 'created_at'],
    room_focus_sessions: ['id', 'room_id', 'starts_at'],
    room_focus_participants: ['session_id', 'user_id', 'completed_at'],
    room_badges: ['code', 'title', 'sort_order'],
    room_member_badges: ['user_id', 'room_id', 'badge_code', 'awarded_at'],
    room_trials: ['user_id', 'room_id', 'started_at'],
    room_reward_passes: ['user_id', 'issued_at', 'expires_at', 'used_at'],
    room_access: ['user_id', 'via', 'invited_by', 'granted_at', 'revoked_at'],
    room_app_invites: ['code', 'owner_id', 'used_by', 'used_at', 'created_at'],
  };
  for (const [table, cols] of Object.entries(need)) {
    const declared = sqlColumns(table);
    for (const col of cols) assert.ok(declared.includes(col), `${table}.${col}`);
  }
});

test('v5/v6: مفاتيح الإعدادات والحدود', { skip }, () => {
  // rooms_presence في v7 و rooms_study/rooms_awards في v8..v11 (واختباراتهم تحت)، فهنا اللي معرّف في v5/v6 بس
  for (const key of Object.keys(GROWTH_SETTINGS).filter((k) => !['rooms_presence', 'rooms_study', 'rooms_awards'].includes(k))) assert.ok(sql.includes(`'${key}'`), key);
  for (const f of GROWTH_SETTINGS.rooms_rewards.fields) assert.ok(sql.includes(`"${f.key}"`), f.key);
  for (const key of ['max_active_challenges', 'max_challenges_per_room', 'max_challenge_log_per_call', 'max_focus_sessions_per_day', 'max_free_rooms_per_student']) {
    assert.ok(LIMIT_FIELDS.some((f) => f.key === key), key);
    assert.ok(sql.includes(`"${key}"`), `${key} في الـSQL`);
  }
  assert.ok(sql.includes('reward_seat_quota'));
});

// تحديث ٧: إعداد rooms_presence (ملف supabase_rooms_v7_today.sql، بيتخطى نفسه لو مش في sql/)
const v7 = path('supabase_rooms_v7_today.sql');
test('v7: مفتاح rooms_presence وحقوله في الـSQL', { skip: existsSync(v7) ? false : 'ملف v7 مش موجود في sql/' }, () => {
  const text = readFileSync(v7, 'utf8');
  assert.ok(text.includes('rooms_presence'));
  for (const f of GROWTH_SETTINGS.rooms_presence.fields) assert.ok(text.includes(f.key), f.key);
});

// تحديثات ٨ لـ ١١: جلسات المذاكرة والمكافآت (ملفات supabase_rooms_v8..v11، بتتخطى لو مش في sql/)
import { STUDY_RPC, buildEndSessionParams, buildResolveProfileReportParams, buildRoomSessionsParams, buildSessionMembersParams, buildSetDailyCountParams, buildSetStudyMaxParams } from '../../src/lib/roomsStudy.js';
import { CONTROL_LEVELS } from '../../src/lib/rooms.js';

const studyFiles = ['supabase_rooms_v8_study_session.sql', 'supabase_rooms_v9_daily_tasks.sql', 'supabase_rooms_v10_catchup_rank.sql', 'supabase_rooms_v11_awards.sql'].map(path);
const haveStudy = studyFiles.every((f) => existsSync(f));
const studySql = haveStudy ? studyFiles.map((f) => readFileSync(f, 'utf8')).join('\n') : '';
const skipStudy = haveStudy ? false : 'ملفات v8..v11 مش كلها في sql/ (انسخها هناك عشان العقد يتفعّل)';

function studyParams(fn) {
  const all = [...studySql.matchAll(new RegExp(`create or replace function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*(?:returns|\\n)`, 'g'))];
  assert.ok(all.length, `الدالة ${fn} مش موجودة`);
  return all[all.length - 1][1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
}

test('v8..v11: باراميترات الدوال مطابقة بالحرف', { skip: skipStudy }, () => {
  const calls = {
    [STUDY_RPC.setStudyMax]: buildSetStudyMaxParams('r', 60),
    [STUDY_RPC.setDailyCount]: buildSetDailyCountParams('r', 5),
    [STUDY_RPC.resolveProfileReport]: buildResolveProfileReportParams('p', true),
    [STUDY_RPC.roomSessions]: buildRoomSessionsParams('r'),
    [STUDY_RPC.sessionMembers]: buildSessionMembersParams('s'),
    [STUDY_RPC.endSession]: buildEndSessionParams('s'),
  };
  for (const [fn, params] of Object.entries(calls)) assert.deepEqual(Object.keys(params).sort(), studyParams(fn).sort(), fn);
  for (const fn of [STUDY_RPC.profileReports, STUDY_RPC.purge, STUDY_RPC.generateAwards]) assert.deepEqual(studyParams(fn), [], fn); // من غير باراميترات
});

test('v8..v11: مستويات الإيقاف والإعدادات والأعمدة', { skip: skipStudy }, () => {
  for (const key of ['study', 'tasks', 'catchup', 'awards']) assert.ok(CONTROL_LEVELS.some((l) => l.key === key) && studySql.includes(`'${key}'`), key);
  for (const key of Object.keys(GROWTH_SETTINGS).filter((k) => ['rooms_study', 'rooms_awards'].includes(k))) {
    assert.ok(studySql.includes(`'${key}'`), key);
    for (const f of GROWTH_SETTINGS[key].fields) assert.ok(studySql.includes(`"${f.key}"`) || studySql.includes(`'${f.key}'`), `${key}.${f.key}`); // JSON حرفي أو jsonb_build_object
  }
  for (const col of ['session_max_minutes', 'daily_tasks_count']) assert.ok(studySql.includes(col), col);
  for (const metric of ['room_study_hours', 'room_streak', 'room_tasks_done', 'room_awards']) assert.ok(studySql.includes(metric), metric);
});
