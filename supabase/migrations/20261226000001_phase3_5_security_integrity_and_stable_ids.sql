-- =============================================================================
-- Giai đoạn 3.5: Bảo vệ dữ liệu ngày học, hồ sơ người dùng, thu hồi quyền ghi
-- trực tiếp từ client, nâng cấp sync_progress sang SECURITY DEFINER có kiểm tra
-- nghiêm ngặt và chuẩn hóa ánh xạ mã chặng ổn định (stable batch IDs).
--
-- Lưu ý:
--  - KHÔNG sửa 2 migration đã triển khai trước đó.
--  - Bảo toàn 100% tiến độ cá nhân hiện có (kể cả học offline > 48 giờ).
--  - Chưa triển khai bảng xếp hạng (GĐ 4) hay trang Admin (GĐ 5).
-- =============================================================================

begin;

-- =============================================================================
-- 1. Bảng cấu hình tập trung cho quy tắc xác minh ngày học & xếp hạng tương lai
-- =============================================================================
create table if not exists public.study_integrity_config (
    id smallint primary key default 1 check (id = 1),
    default_timezone text not null default 'Asia/Ho_Chi_Minh',
    min_valid_activities_per_day integer not null default 5 check (min_valid_activities_per_day between 1 and 500),
    max_backfill_hours integer not null default 48 check (max_backfill_hours between 0 and 720),
    max_event_delta integer not null default 500 check (max_event_delta between 1 and 5000),
    updated_at timestamptz not null default timezone('utc', now())
);

insert into public.study_integrity_config (
    id, default_timezone, min_valid_activities_per_day, max_backfill_hours, max_event_delta
)
values (1, 'Asia/Ho_Chi_Minh', 5, 48, 500)
on conflict (id) do nothing;

alter table public.study_integrity_config enable row level security;
alter table public.study_integrity_config force row level security;

revoke all on table public.study_integrity_config from public, anon, authenticated;
grant select on table public.study_integrity_config to authenticated;

drop policy if exists study_integrity_config_select_auth on public.study_integrity_config;
create policy study_integrity_config_select_auth
    on public.study_integrity_config
    for select
    to authenticated
    using (true);

-- =============================================================================
-- 2. Bảng ánh xạ mã chặng cũ (<unitId>::<part>) -> mã chặng ổn định (batch-*)
-- =============================================================================
create table if not exists public.content_batch_id_map (
    legacy_key text primary key check (char_length(btrim(legacy_key)) between 1 and 160),
    stable_id text not null check (char_length(btrim(stable_id)) between 1 and 160 and position('::' in stable_id) = 0),
    created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_content_batch_id_map_stable_id
    on public.content_batch_id_map (stable_id);

alter table public.content_batch_id_map enable row level security;
alter table public.content_batch_id_map force row level security;

revoke all on table public.content_batch_id_map from public, anon, authenticated;
grant select on table public.content_batch_id_map to authenticated;

drop policy if exists content_batch_id_map_select_auth on public.content_batch_id_map;
create policy content_batch_id_map_select_auth
    on public.content_batch_id_map
    for select
    to authenticated
    using (true);

insert into public.content_batch_id_map (legacy_key, stable_id) values
    ('n5-bai01::Chặng 1', 'batch-n5-bai01-01'),
    ('n5-bai01::Chặng 2', 'batch-n5-bai01-02'),
    ('n5-bai01::ALL', 'batch-n5-bai01-all'),
    ('n5-bai02::Chặng 1', 'batch-n5-bai02-01'),
    ('n5-bai02::Chặng 2', 'batch-n5-bai02-02'),
    ('n5-bai02::ALL', 'batch-n5-bai02-all'),
    ('n5-bai03::Chặng 1', 'batch-n5-bai03-01'),
    ('n5-bai03::Chặng 2', 'batch-n5-bai03-02'),
    ('n5-bai03::ALL', 'batch-n5-bai03-all'),
    ('n5-bai04::Chặng 1', 'batch-n5-bai04-01'),
    ('n5-bai04::Chặng 2', 'batch-n5-bai04-02'),
    ('n5-bai04::ALL', 'batch-n5-bai04-all'),
    ('n5-bai05::Chặng 1', 'batch-n5-bai05-01'),
    ('n5-bai05::Chặng 2', 'batch-n5-bai05-02'),
    ('n5-bai05::ALL', 'batch-n5-bai05-all'),
    ('n5-bai06::Chặng 1', 'batch-n5-bai06-01'),
    ('n5-bai06::Chặng 2', 'batch-n5-bai06-02'),
    ('n5-bai06::ALL', 'batch-n5-bai06-all'),
    ('n5-bai07::Chặng 1', 'batch-n5-bai07-01'),
    ('n5-bai07::Chặng 2', 'batch-n5-bai07-02'),
    ('n5-bai07::ALL', 'batch-n5-bai07-all'),
    ('n5-bai08::Chặng 1', 'batch-n5-bai08-01'),
    ('n5-bai08::Chặng 2', 'batch-n5-bai08-02'),
    ('n5-bai08::ALL', 'batch-n5-bai08-all'),
    ('n5-bai09::Chặng 1', 'batch-n5-bai09-01'),
    ('n5-bai09::Chặng 2', 'batch-n5-bai09-02'),
    ('n5-bai09::ALL', 'batch-n5-bai09-all'),
    ('n5-bai10::Chặng 1', 'batch-n5-bai10-01'),
    ('n5-bai10::Chặng 2', 'batch-n5-bai10-02'),
    ('n5-bai10::ALL', 'batch-n5-bai10-all'),
    ('n5-bai11::Chặng 1', 'batch-n5-bai11-01'),
    ('n5-bai11::Chặng 2', 'batch-n5-bai11-02'),
    ('n5-bai11::ALL', 'batch-n5-bai11-all'),
    ('n5-bai12::Chặng 1', 'batch-n5-bai12-01'),
    ('n5-bai12::Chặng 2', 'batch-n5-bai12-02'),
    ('n5-bai12::ALL', 'batch-n5-bai12-all'),
    ('n5-bai13::Chặng 1', 'batch-n5-bai13-01'),
    ('n5-bai13::Chặng 2', 'batch-n5-bai13-02'),
    ('n5-bai13::ALL', 'batch-n5-bai13-all'),
    ('n5-bai14::Chặng 1', 'batch-n5-bai14-01'),
    ('n5-bai14::Chặng 2', 'batch-n5-bai14-02'),
    ('n5-bai14::ALL', 'batch-n5-bai14-all'),
    ('n5-bai15::Chặng 1', 'batch-n5-bai15-01'),
    ('n5-bai15::ALL', 'batch-n5-bai15-all'),
    ('n5-bai16::Chặng 1', 'batch-n5-bai16-01'),
    ('n5-bai16::Chặng 2', 'batch-n5-bai16-02'),
    ('n5-bai16::ALL', 'batch-n5-bai16-all'),
    ('n5-bai17::Chặng 1', 'batch-n5-bai17-01'),
    ('n5-bai17::Chặng 2', 'batch-n5-bai17-02'),
    ('n5-bai17::ALL', 'batch-n5-bai17-all'),
    ('n5-bai18::Chặng 1', 'batch-n5-bai18-01'),
    ('n5-bai18::ALL', 'batch-n5-bai18-all'),
    ('n5-bai19::Chặng 1', 'batch-n5-bai19-01'),
    ('n5-bai19::ALL', 'batch-n5-bai19-all'),
    ('n5-bai20::Chặng 1', 'batch-n5-bai20-01'),
    ('n5-bai20::ALL', 'batch-n5-bai20-all'),
    ('n5-bai21::Chặng 1', 'batch-n5-bai21-01'),
    ('n5-bai21::Chặng 2', 'batch-n5-bai21-02'),
    ('n5-bai21::ALL', 'batch-n5-bai21-all'),
    ('n5-bai22::Chặng 1', 'batch-n5-bai22-01'),
    ('n5-bai22::ALL', 'batch-n5-bai22-all'),
    ('n5-bai23::Chặng 1', 'batch-n5-bai23-01'),
    ('n5-bai23::ALL', 'batch-n5-bai23-all'),
    ('n5-bai24::Chặng 1', 'batch-n5-bai24-01'),
    ('n5-bai24::ALL', 'batch-n5-bai24-all'),
    ('n5-bai25::Chặng 1', 'batch-n5-bai25-01'),
    ('n5-bai25::ALL', 'batch-n5-bai25-all'),
    ('n4-bai26::Chặng 1', 'batch-n4-bai26-01'),
    ('n4-bai26::Chặng 2', 'batch-n4-bai26-02'),
    ('n4-bai26::ALL', 'batch-n4-bai26-all'),
    ('n4-bai27::Chặng 1', 'batch-n4-bai27-01'),
    ('n4-bai27::Chặng 2', 'batch-n4-bai27-02'),
    ('n4-bai27::ALL', 'batch-n4-bai27-all'),
    ('n4-bai28::Chặng 1', 'batch-n4-bai28-01'),
    ('n4-bai28::Chặng 2', 'batch-n4-bai28-02'),
    ('n4-bai28::ALL', 'batch-n4-bai28-all'),
    ('n4-bai29::Chặng 1', 'batch-n4-bai29-01'),
    ('n4-bai29::Chặng 2', 'batch-n4-bai29-02'),
    ('n4-bai29::ALL', 'batch-n4-bai29-all'),
    ('n4-bai30::Chặng 1', 'batch-n4-bai30-01'),
    ('n4-bai30::Chặng 2', 'batch-n4-bai30-02'),
    ('n4-bai30::ALL', 'batch-n4-bai30-all'),
    ('n4-bai31::Chặng 1', 'batch-n4-bai31-01'),
    ('n4-bai31::Chặng 2', 'batch-n4-bai31-02'),
    ('n4-bai31::ALL', 'batch-n4-bai31-all'),
    ('n4-bai32::Chặng 1', 'batch-n4-bai32-01'),
    ('n4-bai32::Chặng 2', 'batch-n4-bai32-02'),
    ('n4-bai32::ALL', 'batch-n4-bai32-all'),
    ('n4-bai33::Chặng 1', 'batch-n4-bai33-01'),
    ('n4-bai33::Chặng 2', 'batch-n4-bai33-02'),
    ('n4-bai33::ALL', 'batch-n4-bai33-all'),
    ('n4-bai34::Chặng 1', 'batch-n4-bai34-01'),
    ('n4-bai34::Chặng 2', 'batch-n4-bai34-02'),
    ('n4-bai34::ALL', 'batch-n4-bai34-all'),
    ('n4-bai35::Chặng 1', 'batch-n4-bai35-01'),
    ('n4-bai35::Chặng 2', 'batch-n4-bai35-02'),
    ('n4-bai35::ALL', 'batch-n4-bai35-all'),
    ('n4-bai36::Chặng 1', 'batch-n4-bai36-01'),
    ('n4-bai36::Chặng 2', 'batch-n4-bai36-02'),
    ('n4-bai36::ALL', 'batch-n4-bai36-all'),
    ('n4-bai37::Chặng 1', 'batch-n4-bai37-01'),
    ('n4-bai37::Chặng 2', 'batch-n4-bai37-02'),
    ('n4-bai37::ALL', 'batch-n4-bai37-all'),
    ('n4-bai38::Chặng 1', 'batch-n4-bai38-01'),
    ('n4-bai38::Chặng 2', 'batch-n4-bai38-02'),
    ('n4-bai38::ALL', 'batch-n4-bai38-all'),
    ('n4-bai39::Chặng 1', 'batch-n4-bai39-01'),
    ('n4-bai39::Chặng 2', 'batch-n4-bai39-02'),
    ('n4-bai39::ALL', 'batch-n4-bai39-all'),
    ('n4-bai40::Chặng 1', 'batch-n4-bai40-01'),
    ('n4-bai40::Chặng 2', 'batch-n4-bai40-02'),
    ('n4-bai40::ALL', 'batch-n4-bai40-all'),
    ('n4-bai41::Chặng 1', 'batch-n4-bai41-01'),
    ('n4-bai41::Chặng 2', 'batch-n4-bai41-02'),
    ('n4-bai41::ALL', 'batch-n4-bai41-all'),
    ('n4-bai42::Chặng 1', 'batch-n4-bai42-01'),
    ('n4-bai42::Chặng 2', 'batch-n4-bai42-02'),
    ('n4-bai42::ALL', 'batch-n4-bai42-all'),
    ('n4-bai43::Chặng 1', 'batch-n4-bai43-01'),
    ('n4-bai43::Chặng 2', 'batch-n4-bai43-02'),
    ('n4-bai43::ALL', 'batch-n4-bai43-all'),
    ('n4-bai44::Chặng 1', 'batch-n4-bai44-01'),
    ('n4-bai44::Chặng 2', 'batch-n4-bai44-02'),
    ('n4-bai44::ALL', 'batch-n4-bai44-all'),
    ('n4-bai45::Chặng 1', 'batch-n4-bai45-01'),
    ('n4-bai45::Chặng 2', 'batch-n4-bai45-02'),
    ('n4-bai45::ALL', 'batch-n4-bai45-all'),
    ('n4-bai46::Chặng 1', 'batch-n4-bai46-01'),
    ('n4-bai46::Chặng 2', 'batch-n4-bai46-02'),
    ('n4-bai46::ALL', 'batch-n4-bai46-all'),
    ('n4-bai47::Chặng 1', 'batch-n4-bai47-01'),
    ('n4-bai47::Chặng 2', 'batch-n4-bai47-02'),
    ('n4-bai47::ALL', 'batch-n4-bai47-all'),
    ('n4-bai48::Chặng 1', 'batch-n4-bai48-01'),
    ('n4-bai48::Chặng 2', 'batch-n4-bai48-02'),
    ('n4-bai48::ALL', 'batch-n4-bai48-all'),
    ('n4-bai49::Chặng 1', 'batch-n4-bai49-01'),
    ('n4-bai49::Chặng 2', 'batch-n4-bai49-02'),
    ('n4-bai49::ALL', 'batch-n4-bai49-all'),
    ('n4-bai50::Chặng 1', 'batch-n4-bai50-01'),
    ('n4-bai50::Chặng 2', 'batch-n4-bai50-02'),
    ('n4-bai50::ALL', 'batch-n4-bai50-all'),
    ('unit01::Chặng 1 (001~030)', 'batch-unit01-01'),
    ('unit01::Chặng 2 (031~060)', 'batch-unit01-02'),
    ('unit01::Chặng 3 (061~090)', 'batch-unit01-03'),
    ('unit01::Chặng 4 (091~120)', 'batch-unit01-04'),
    ('unit01::ALL', 'batch-unit01-all'),
    ('unit02::Chặng 1 (121~145)', 'batch-unit02-01'),
    ('unit02::Chặng 2 (146~170)', 'batch-unit02-02'),
    ('unit02::Chặng 3 (171~195)', 'batch-unit02-03'),
    ('unit02::Chặng 4 (196~220)', 'batch-unit02-04'),
    ('unit02::Chặng 5 (221~240)', 'batch-unit02-05'),
    ('unit02::Chặng 6 (241~258)', 'batch-unit02-06'),
    ('unit02::ALL', 'batch-unit02-all'),
    ('unit03::Chặng 1 (259~283)', 'batch-unit03-01'),
    ('unit03::Chặng 2 (284~308)', 'batch-unit03-02'),
    ('unit03::ALL', 'batch-unit03-all'),
    ('unit04::Chặng 1 (309~333)', 'batch-unit04-01'),
    ('unit04::Chặng 2 (334~358)', 'batch-unit04-02'),
    ('unit04::ALL', 'batch-unit04-all'),
    ('unit05::Chặng 1 (359~383)', 'batch-unit05-01'),
    ('unit05::Chặng 2 (384~408)', 'batch-unit05-02'),
    ('unit05::ALL', 'batch-unit05-all'),
    ('unit06::Chặng 1 (409~433)', 'batch-unit06-01'),
    ('unit06::Chặng 2 (434~458)', 'batch-unit06-02'),
    ('unit06::ALL', 'batch-unit06-all'),
    ('unit07::Chặng 1 (459~483)', 'batch-unit07-01'),
    ('unit07::Chặng 2 (484~508)', 'batch-unit07-02'),
    ('unit07::ALL', 'batch-unit07-all'),
    ('unit08::Chặng 1 (509~533)', 'batch-unit08-01'),
    ('unit08::Chặng 2 (534~558)', 'batch-unit08-02'),
    ('unit08::ALL', 'batch-unit08-all'),
    ('unit09::Chặng 1 (559~583)', 'batch-unit09-01'),
    ('unit09::Chặng 2 (584~608)', 'batch-unit09-02'),
    ('unit09::ALL', 'batch-unit09-all'),
    ('unit10::Chặng 1 (609~633)', 'batch-unit10-01'),
    ('unit10::Chặng 2 (634~658)', 'batch-unit10-02'),
    ('unit10::ALL', 'batch-unit10-all'),
    ('unit11::Chặng 1 (659~686)', 'batch-unit11-01'),
    ('unit11::Chặng 2 (687~713)', 'batch-unit11-02'),
    ('unit11::ALL', 'batch-unit11-all'),
    ('unit12::Chặng 1 (714~741)', 'batch-unit12-01'),
    ('unit12::Chặng 2 (742~768)', 'batch-unit12-02'),
    ('unit12::ALL', 'batch-unit12-all'),
    ('unit13::Chặng 1 (769~796)', 'batch-unit13-01'),
    ('unit13::Chặng 2 (797~824)', 'batch-unit13-02'),
    ('unit13::ALL', 'batch-unit13-all'),
    ('unit14::Chặng 1 (825~852)', 'batch-unit14-01'),
    ('unit14::Chặng 2 (853~880)', 'batch-unit14-02'),
    ('unit14::ALL', 'batch-unit14-all')
on conflict (legacy_key) do nothing;

-- =============================================================================
-- 3. Chuyển đổi idempotent tiến độ chặng cũ -> mã ổn định (có bảng sao lưu rollback)
-- =============================================================================
create table if not exists public.user_completed_batches_migration_backup (
    user_id uuid not null,
    legacy_batch_key text not null,
    stable_batch_key text not null,
    best_pct smallint not null,
    total integer not null,
    last_played_at timestamptz not null,
    backed_up_at timestamptz not null default timezone('utc', now()),
    primary key (user_id, legacy_batch_key)
);

alter table public.user_completed_batches_migration_backup enable row level security;
alter table public.user_completed_batches_migration_backup force row level security;
revoke all on table public.user_completed_batches_migration_backup from public, anon, authenticated;

insert into public.user_completed_batches_migration_backup (
    user_id, legacy_batch_key, stable_batch_key, best_pct, total, last_played_at
)
select
    b.user_id,
    b.batch_key,
    m.stable_id,
    b.best_pct,
    b.total,
    b.last_played_at
from public.user_completed_batches b
join public.content_batch_id_map m on m.legacy_key = b.batch_key
on conflict (user_id, legacy_batch_key) do nothing;

insert into public.user_completed_batches as target (
    user_id, batch_key, best_pct, total, last_played_at
)
select
    b.user_id,
    m.stable_id,
    b.best_pct,
    b.total,
    b.last_played_at
from public.user_completed_batches b
join public.content_batch_id_map m on m.legacy_key = b.batch_key
on conflict (user_id, batch_key) do update set
    best_pct = greatest(target.best_pct, excluded.best_pct),
    total = case when excluded.last_played_at >= target.last_played_at and excluded.total > 0
                 then excluded.total else greatest(target.total, excluded.total) end,
    last_played_at = greatest(target.last_played_at, excluded.last_played_at);

delete from public.user_completed_batches b
using public.content_batch_id_map m
where b.batch_key = m.legacy_key;

-- =============================================================================
-- 4. Phân tách dữ liệu ngày học cá nhân với điều kiện xếp hạng tương lai
-- =============================================================================
alter table public.user_study_days
    add column if not exists first_synced_at timestamptz not null default timezone('utc', now()),
    add column if not exists eligible_study_count integer not null default 0 check (eligible_study_count >= 0),
    add column if not exists leaderboard_eligible boolean not null default false,
    add column if not exists ineligible_reason text;

update public.user_study_days
set ineligible_reason = coalesce(ineligible_reason, 'pre_phase3_5_history')
where leaderboard_eligible = false
  and eligible_study_count = 0
  and ineligible_reason is null;

-- =============================================================================
-- 5. Thu hồi toàn bộ quyền ghi trực tiếp từ client (authenticated / anon)
--    Mọi thao tác ghi phải đi qua RPC có kiểm soát chặt chẽ phía server.
-- =============================================================================
revoke insert, update, delete on table public.user_profiles from public, anon, authenticated;
revoke insert, update, delete on table public.user_vocab_states from public, anon, authenticated;
revoke insert, update, delete on table public.user_completed_batches from public, anon, authenticated;
revoke insert, update, delete on table public.user_study_days from public, anon, authenticated;
revoke insert, update, delete on table public.sync_applied_events from public, anon, authenticated;
revoke usage on sequence public.sync_revision_seq from public, anon, authenticated;

-- Defense-in-depth: gỡ bỏ policy ghi trực tiếp trên 5 bảng, giữ nguyên policy SELECT theo auth.uid()
drop policy if exists user_profiles_insert_own on public.user_profiles;
drop policy if exists user_profiles_update_own on public.user_profiles;
drop policy if exists user_profiles_delete_own on public.user_profiles;

drop policy if exists user_vocab_states_insert_own on public.user_vocab_states;
drop policy if exists user_vocab_states_update_own on public.user_vocab_states;
drop policy if exists user_vocab_states_delete_own on public.user_vocab_states;

drop policy if exists user_completed_batches_insert_own on public.user_completed_batches;
drop policy if exists user_completed_batches_update_own on public.user_completed_batches;
drop policy if exists user_completed_batches_delete_own on public.user_completed_batches;

drop policy if exists user_study_days_insert_own on public.user_study_days;
drop policy if exists user_study_days_update_own on public.user_study_days;
drop policy if exists user_study_days_delete_own on public.user_study_days;

drop policy if exists sync_applied_events_insert_own on public.sync_applied_events;
drop policy if exists sync_applied_events_update_own on public.sync_applied_events;
drop policy if exists sync_applied_events_delete_own on public.sync_applied_events;

-- =============================================================================
-- 6. Nâng cấp sync_progress sang SECURITY DEFINER có kiểm tra toàn diện
--    - Xác thực bắt buộc auth.uid() = p_user_id (không tin user_id client tự khai).
--    - Chặn ngày học tương lai theo đồng hồ server + múi giờ hợp lệ.
--    - Bảo toàn 100% tiến độ học cá nhân ngay cả khi offline > 48 giờ.
--    - Ghi nhận cờ đủ điều kiện xếp hạng tương lai theo cấu hình tập trung.
--    - Ánh xạ tự động batchKey cũ -> stable_id để tương thích client cũ.
-- =============================================================================
create or replace function public.sync_progress(
    p_user_id uuid, p_events jsonb, p_since bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    uid uuid := (select auth.uid());
    cfg record;
    prof record;
    evt jsonb;
    payload jsonb;
    kind text;
    day_number integer;
    evt_local_date date;
    tz_off smallint;
    server_local_today date;
    day_end_utc timestamptz;
    activity_delta integer;
    is_imported boolean;
    add_eligible integer;
    reason text;
    word_id integer;
    raw_batch_key text;
    canonical_batch_key text;
    batch_best_pct smallint;
    batch_total integer;
    batch_played_at timestamptz;
    next_daily_goal smallint;
    previous_stage integer;
    previous_due bigint;
    stage integer;
    due bigint;
    day_start bigint;
    result jsonb;
begin
    if uid is null or uid is distinct from p_user_id then
        raise exception 'Account changed' using errcode = '42501';
    end if;
    if p_since is null or p_since < 0 or jsonb_typeof(p_events) is distinct from 'array'
        or jsonb_array_length(p_events) > 100 then
        raise exception 'Invalid sync request' using errcode = '22023';
    end if;

    -- Khóa giao dịch theo học viên trước khi cấp revision để tránh race condition giữa nhiều tab/thiết bị.
    perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

    insert into public.user_profiles(user_id) values (uid) on conflict do nothing;

    select default_timezone, min_valid_activities_per_day, max_backfill_hours, max_event_delta
    into cfg
    from public.study_integrity_config
    where id = 1;

    if not found then
        cfg := row('Asia/Ho_Chi_Minh'::text, 5::integer, 48::integer, 500::integer);
    end if;

    select leaderboard_opt_in, leaderboard_opted_in_at
    into prof
    from public.user_profiles
    where user_id = uid;

    for evt in select value from jsonb_array_elements(p_events) loop
        if (evt->>'userId')::uuid is distinct from uid then
            raise exception 'Unexpected event owner' using errcode = '42501';
        end if;
        kind := evt->>'type';
        payload := evt->'payload';
        if payload is null or jsonb_typeof(payload) is distinct from 'object' then
            raise exception 'Invalid sync request' using errcode = '22023';
        end if;

        day_number := (evt->>'localDay')::integer;
        evt_local_date := (evt->>'localDate')::date;
        tz_off := (evt->>'tzOffsetMinutes')::smallint;

        if day_number is null or day_number < 0 or day_number > 100000
            or evt_local_date is null
            or date '1970-01-01' + day_number is distinct from evt_local_date then
            raise exception 'Inconsistent study date' using errcode = '22007';
        end if;

        if tz_off is null or tz_off < -840 or tz_off > 720 then
            raise exception 'Invalid timezone offset' using errcode = '22003';
        end if;

        -- JS getTimezoneOffset() = UTC - local (UTC+7 => -420), nên local_now = utc_now - tz_off phút.
        server_local_today := (timezone('utc', now()) - make_interval(mins => tz_off))::date;
        if evt_local_date > server_local_today then
            raise exception 'Future study date not allowed' using errcode = '22007';
        end if;

        insert into public.sync_applied_events
            (user_id, event_id, event_type, local_day, local_date, tz_offset_minutes)
        values (uid, (evt->>'eventId')::uuid, kind, day_number, evt_local_date, tz_off)
        on conflict (user_id, event_id) do nothing;
        if not found then
            continue;
        end if;

        case kind
        when 'vocab_saved' then
            word_id := (payload->>'vocabId')::integer;
            if word_id is null or word_id <= 0 then
                raise exception 'Invalid vocab id' using errcode = '22003';
            end if;
            insert into public.user_vocab_states(user_id, vocab_id, is_saved)
            values (uid, word_id, (payload->>'saved')::boolean)
            on conflict (user_id, vocab_id) do update set is_saved = excluded.is_saved;

        when 'vocab_wrong' then
            word_id := (payload->>'vocabId')::integer;
            if word_id is null or word_id <= 0 then
                raise exception 'Invalid vocab id' using errcode = '22003';
            end if;
            insert into public.user_vocab_states(user_id, vocab_id, is_wrong)
            values (uid, word_id, (payload->>'wrong')::boolean)
            on conflict (user_id, vocab_id) do update set is_wrong = excluded.is_wrong;

        when 'vocab_mastered' then
            word_id := (payload->>'vocabId')::integer;
            if word_id is null or word_id <= 0 then
                raise exception 'Invalid vocab id' using errcode = '22003';
            end if;
            insert into public.user_vocab_states(user_id, vocab_id, is_mastered)
            values (uid, word_id, (payload->>'mastered')::boolean)
            on conflict (user_id, vocab_id) do update set is_mastered = excluded.is_mastered;

        when 'review_answer' then
            word_id := (payload->>'vocabId')::integer;
            if word_id is null or word_id <= 0 then
                raise exception 'Invalid vocab id' using errcode = '22003';
            end if;
            select review_stage, review_due_ms into previous_stage, previous_due
            from public.user_vocab_states where user_id = uid and vocab_id = word_id;
            stage := (payload->>'stage')::integer;
            due := (payload->>'due')::bigint;
            if payload ? 'dayStart' then
                day_start := (payload->>'dayStart')::bigint;
                if (payload->>'correct')::boolean then
                    if previous_stage >= 0 and previous_due > day_start then continue; end if;
                    stage := least(coalesce(previous_stage, -1) + 1, 4);
                    due := (payload->'dueDates'->>stage)::bigint;
                else
                    stage := -1;
                    due := day_start;
                end if;
            elsif coalesce((payload->>'imported')::boolean, false) and
                  (previous_stage, previous_due) >= (stage, due) then
                continue;
            end if;
            if stage is null or stage < -1 or stage > 4 or due is null or due < 0 then
                raise exception 'Invalid review' using errcode = '22003';
            end if;
            insert into public.user_vocab_states(user_id, vocab_id, review_stage, review_due_ms)
            values (uid, word_id, stage, due)
            on conflict (user_id, vocab_id) do update
            set review_stage = excluded.review_stage, review_due_ms = excluded.review_due_ms;

        when 'batch_completed' then
            raw_batch_key := btrim(coalesce(payload->>'batchKey', ''));
            batch_best_pct := (payload->>'bestPct')::smallint;
            batch_total := coalesce((payload->>'total')::integer, 0);
            batch_played_at := coalesce((payload->>'lastPlayedAt')::timestamptz, timezone('utc', now()));

            if char_length(raw_batch_key) < 1 or char_length(raw_batch_key) > 160
                or batch_best_pct is null or batch_best_pct < 0 or batch_best_pct > 100
                or batch_total < 0 then
                raise exception 'Invalid batch completion' using errcode = '22003';
            end if;

            select coalesce(
                (select m.stable_id from public.content_batch_id_map m where m.legacy_key = raw_batch_key),
                raw_batch_key
            ) into canonical_batch_key;

            insert into public.user_completed_batches as b
                (user_id, batch_key, best_pct, total, last_played_at)
            values (uid, canonical_batch_key, batch_best_pct, batch_total, batch_played_at)
            on conflict (user_id, batch_key) do update set
                best_pct = greatest(b.best_pct, excluded.best_pct),
                total = case when excluded.last_played_at >= b.last_played_at
                             then excluded.total else b.total end,
                last_played_at = greatest(b.last_played_at, excluded.last_played_at);

        when 'study_activity' then
            activity_delta := (payload->>'delta')::integer;
            is_imported := coalesce((payload->>'imported')::boolean, false);
            if activity_delta is null or activity_delta < 1 or activity_delta > cfg.max_event_delta then
                raise exception 'Invalid study activity' using errcode = '22003';
            end if;

            -- Kiểm tra điều kiện đủ chuẩn xếp hạng tương lai (KHÔNG chặn tiến độ cá nhân khi offline > 48h).
            day_end_utc := ((evt_local_date + 1)::timestamp at time zone cfg.default_timezone);
            add_eligible := 0;
            reason := null;

            if is_imported then
                reason := 'imported_history';
            elsif not coalesce(prof.leaderboard_opt_in, false) or prof.leaderboard_opted_in_at is null then
                reason := 'not_opted_in';
            elsif day_end_utc <= prof.leaderboard_opted_in_at then
                reason := 'before_opt_in';
            elsif timezone('utc', now()) > day_end_utc + make_interval(hours => cfg.max_backfill_hours) then
                reason := 'offline_over_48h';
            else
                add_eligible := activity_delta;
            end if;

            insert into public.user_study_days as d (
                user_id,
                local_day,
                local_date,
                tz_offset_minutes,
                study_count,
                first_synced_at,
                eligible_study_count,
                leaderboard_eligible,
                ineligible_reason
            )
            values (
                uid,
                day_number,
                evt_local_date,
                tz_off,
                activity_delta,
                timezone('utc', now()),
                add_eligible,
                add_eligible >= cfg.min_valid_activities_per_day,
                case
                    when add_eligible >= cfg.min_valid_activities_per_day then null
                    when reason is not null then reason
                    else 'below_daily_min'
                end
            )
            on conflict (user_id, local_day) do update set
                study_count = case when is_imported
                    then greatest(d.study_count, excluded.study_count)
                    else d.study_count + excluded.study_count end,
                eligible_study_count = d.eligible_study_count + excluded.eligible_study_count,
                leaderboard_eligible = (d.eligible_study_count + excluded.eligible_study_count) >= cfg.min_valid_activities_per_day,
                ineligible_reason = case
                    when (d.eligible_study_count + excluded.eligible_study_count) >= cfg.min_valid_activities_per_day then null
                    when excluded.eligible_study_count > 0 then 'below_daily_min'
                    else coalesce(d.ineligible_reason, excluded.ineligible_reason)
                end;

        when 'daily_goal' then
            next_daily_goal := (payload->>'dailyGoal')::smallint;
            if next_daily_goal is null or next_daily_goal not in (10, 20, 30, 50) then
                raise exception 'Invalid daily goal' using errcode = '22003';
            end if;
            update public.user_profiles
            set daily_goal = next_daily_goal
            where user_id = uid;

        else
            raise exception 'Unknown study event' using errcode = '22023';
        end case;
    end loop;

    with words as (
        select vocab_id, is_saved, is_wrong, is_mastered, review_stage, review_due_ms, revision
        from public.user_vocab_states where user_id = uid and revision > p_since
    ), batches as (
        select batch_key, best_pct, total, last_played_at, revision
        from public.user_completed_batches where user_id = uid and revision > p_since
    ), days as (
        select local_day, local_date, study_count, revision
        from public.user_study_days where user_id = uid and revision > p_since
    )
    select jsonb_build_object(
        'userId', uid,
        'revision', greatest(p_since, p.revision, (select max(revision) from words),
                             (select max(revision) from batches), (select max(revision) from days)),
        'dailyGoal', case when p.revision > p_since then p.daily_goal end,
        'vocabStates', coalesce((select jsonb_agg(w) from words w), '[]'::jsonb),
        'completedBatches', coalesce((select jsonb_agg(b) from batches b), '[]'::jsonb),
        'studyDays', coalesce((select jsonb_agg(d) from days d), '[]'::jsonb)
    ) into result from public.user_profiles p where p.user_id = uid;
    return result;
end;
$$;

revoke all on function public.sync_progress(uuid, jsonb, bigint) from public, anon;
grant execute on function public.sync_progress(uuid, jsonb, bigint) to authenticated;

-- =============================================================================
-- 7. RPC cập nhật hồ sơ cá nhân an toàn (chỉ cho phép sửa display_name, nickname, daily_goal)
--    và RPC bật/tắt tham gia bảng xếp hạng tương lai (server tự quản lý leaderboard_opted_in_at)
-- =============================================================================
create or replace function public.update_user_profile(
    p_display_name text default null,
    p_nickname text default null,
    p_daily_goal smallint default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    uid uuid := (select auth.uid());
    clean_display_name text;
    clean_nickname text;
    result jsonb;
begin
    if uid is null then
        raise exception 'Not authenticated' using errcode = '42501';
    end if;

    insert into public.user_profiles (user_id)
    values (uid)
    on conflict (user_id) do nothing;

    if p_display_name is not null then
        clean_display_name := btrim(p_display_name);
        if char_length(clean_display_name) > 80 then
            raise exception 'Display name too long' using errcode = '22001';
        end if;
    end if;

    if p_nickname is not null then
        clean_nickname := nullif(btrim(p_nickname), '');
        if clean_nickname is not null and (char_length(clean_nickname) < 2 or char_length(clean_nickname) > 32) then
            raise exception 'Nickname must be between 2 and 32 characters' using errcode = '22001';
        end if;
    end if;

    if p_daily_goal is not null and p_daily_goal not in (10, 20, 30, 50) then
        raise exception 'Invalid daily goal' using errcode = '22003';
    end if;

    update public.user_profiles
    set
        display_name = case when p_display_name is not null then clean_display_name else display_name end,
        nickname = case when p_nickname is not null then clean_nickname else nickname end,
        daily_goal = case when p_daily_goal is not null then p_daily_goal else daily_goal end
    where user_id = uid
    returning jsonb_build_object(
        'userId', user_id,
        'displayName', display_name,
        'nickname', nickname,
        'dailyGoal', daily_goal,
        'leaderboardOptIn', leaderboard_opt_in,
        'leaderboardOptedInAt', leaderboard_opted_in_at,
        'revision', revision
    ) into result;

    return result;
end;
$$;

revoke all on function public.update_user_profile(text, text, smallint) from public, anon;
grant execute on function public.update_user_profile(text, text, smallint) to authenticated;

create or replace function public.set_leaderboard_opt_in(
    p_opt_in boolean,
    p_nickname text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    uid uuid := (select auth.uid());
    cur_opt_in boolean;
    cur_nickname text;
    next_nickname text;
    result jsonb;
begin
    if uid is null then
        raise exception 'Not authenticated' using errcode = '42501';
    end if;
    if p_opt_in is null then
        raise exception 'Invalid opt-in flag' using errcode = '22023';
    end if;

    insert into public.user_profiles (user_id)
    values (uid)
    on conflict (user_id) do nothing;

    select leaderboard_opt_in, nickname
    into cur_opt_in, cur_nickname
    from public.user_profiles
    where user_id = uid
    for update;

    if p_nickname is not null then
        next_nickname := nullif(btrim(p_nickname), '');
    else
        next_nickname := cur_nickname;
    end if;

    if p_opt_in then
        if next_nickname is null or char_length(next_nickname) < 2 or char_length(next_nickname) > 32 then
            raise exception 'Valid nickname (2-32 chars) is required to opt in' using errcode = '22023';
        end if;
    elsif next_nickname is not null and (char_length(next_nickname) < 2 or char_length(next_nickname) > 32) then
        raise exception 'Nickname must be between 2 and 32 characters' using errcode = '22001';
    end if;

    update public.user_profiles
    set
        nickname = next_nickname,
        leaderboard_opt_in = p_opt_in,
        leaderboard_opted_in_at = case
            when p_opt_in and not cur_opt_in then timezone('utc', now())
            when p_opt_in and cur_opt_in then coalesce(leaderboard_opted_in_at, timezone('utc', now()))
            else null
        end
    where user_id = uid
    returning jsonb_build_object(
        'userId', user_id,
        'displayName', display_name,
        'nickname', nickname,
        'dailyGoal', daily_goal,
        'leaderboardOptIn', leaderboard_opt_in,
        'leaderboardOptedInAt', leaderboard_opted_in_at,
        'revision', revision
    ) into result;

    return result;
end;
$$;

revoke all on function public.set_leaderboard_opt_in(boolean, text) from public, anon;
grant execute on function public.set_leaderboard_opt_in(boolean, text) to authenticated;

notify pgrst, 'reload schema';
commit;
