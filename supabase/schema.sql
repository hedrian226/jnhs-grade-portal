-- JNHS Grade Portal production schema
-- Run this entire file once in Supabase SQL Editor.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('admin', 'teacher', 'student');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.grade_status as enum ('draft', 'published');
exception when duplicate_object then null;
end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_by uuid constraint profiles_created_by_fkey references public.profiles(id) on delete set null,
  role public.app_role not null default 'student',
  full_name text not null,
  email text,
  student_number text unique,
  active boolean not null default true,
  must_change_password boolean not null default true,
  student_access_hash text,
  student_pin_ciphertext text,
  failed_login_attempts integer not null default 0 check (failed_login_attempts >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_full_name_length_check check (char_length(trim(full_name)) between 1 and 120),
  constraint profiles_email_length_check check (email is null or char_length(email) <= 254),
  constraint profiles_student_number_length_check check (student_number is null or char_length(trim(student_number)) between 1 and 64),
  constraint profiles_student_hash_check check (student_access_hash is null or student_access_hash ~ '^[0-9a-f]{64}$'),
  constraint profiles_student_pin_ciphertext_length_check check (student_pin_ciphertext is null or char_length(student_pin_ciphertext) between 30 and 512),
  constraint profiles_student_identity_check check (
    (role = 'student' and student_number is not null)
    or (role <> 'student' and student_number is null)
  )
);

alter table public.profiles add column if not exists created_by uuid;
alter table public.profiles add column if not exists student_pin_ciphertext text;
do $$ begin
  alter table public.profiles
    add constraint profiles_created_by_fkey foreign key (created_by) references public.profiles(id) on delete set null;
exception when duplicate_object then null;
end $$;

create table if not exists public.sections (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null constraint sections_created_by_fkey references public.profiles(id) on delete restrict,
  name text not null,
  grade_level text not null,
  school_year text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sections_name_length_check check (char_length(trim(name)) between 1 and 120),
  constraint sections_grade_length_check check (char_length(trim(grade_level)) between 1 and 40),
  constraint sections_year_length_check check (char_length(trim(school_year)) between 4 and 30),
  constraint sections_owner_name_year_key unique (created_by, name, school_year)
);

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null constraint subjects_created_by_fkey references public.profiles(id) on delete restrict,
  code text not null,
  name text not null,
  grade_level text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subjects_code_length_check check (char_length(trim(code)) between 1 and 30),
  constraint subjects_name_length_check check (char_length(trim(name)) between 1 and 120),
  constraint subjects_grade_length_check check (char_length(trim(grade_level)) between 1 and 40),
  constraint subjects_owner_code_key unique (created_by, code)
);

create table if not exists public.teacher_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null constraint teacher_assignments_teacher_id_fkey references public.profiles(id) on delete restrict,
  section_id uuid not null constraint teacher_assignments_section_id_fkey references public.sections(id) on delete restrict,
  subject_id uuid not null constraint teacher_assignments_subject_id_fkey references public.subjects(id) on delete restrict,
  school_year text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teacher_assignments_unique_key unique (teacher_id, section_id, subject_id, school_year)
);

create table if not exists public.student_enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null constraint student_enrollments_student_id_fkey references public.profiles(id) on delete restrict,
  section_id uuid not null constraint student_enrollments_section_id_fkey references public.sections(id) on delete restrict,
  school_year text not null,
  created_by uuid not null constraint student_enrollments_created_by_fkey references public.profiles(id) on delete restrict,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_enrollments_unique_key unique (student_id, section_id, school_year)
);

create table if not exists public.grades (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null constraint grades_student_id_fkey references public.profiles(id) on delete restrict,
  teacher_id uuid not null constraint grades_teacher_id_fkey references public.profiles(id) on delete restrict,
  assignment_id uuid not null constraint grades_assignment_id_fkey references public.teacher_assignments(id) on delete restrict,
  quarter smallint not null check (quarter between 1 and 4),
  grade numeric(5,2) not null check (grade between 0 and 100),
  status public.grade_status not null default 'draft',
  remarks text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint grades_remarks_length_check check (remarks is null or char_length(remarks) <= 500),
  constraint grades_student_class_quarter_key unique (student_id, assignment_id, quarter)
);

create table if not exists public.school_settings (
  id boolean primary key default true check (id),
  school_name text not null default 'Jaen National High School',
  passing_grade numeric(5,2) not null default 75 check (passing_grade between 0 and 100),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid constraint audit_logs_actor_id_fkey references public.profiles(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

insert into public.school_settings (id, school_name, passing_grade)
values (true, 'Jaen National High School', 75)
on conflict (id) do nothing;

create index if not exists profiles_role_idx on public.profiles(role);
create index if not exists profiles_created_by_idx on public.profiles(created_by);
create unique index if not exists profiles_student_number_normalized_key
  on public.profiles (lower(trim(student_number)))
  where role = 'student' and student_number is not null;
create index if not exists sections_created_by_idx on public.sections(created_by);
create index if not exists subjects_created_by_idx on public.subjects(created_by);
create index if not exists teacher_assignments_teacher_idx on public.teacher_assignments(teacher_id);
create index if not exists student_enrollments_student_idx on public.student_enrollments(student_id);
create index if not exists student_enrollments_section_idx on public.student_enrollments(section_id);
create index if not exists grades_teacher_idx on public.grades(teacher_id);
create index if not exists grades_student_status_idx on public.grades(student_id, status);
create index if not exists audit_logs_created_idx on public.audit_logs(created_at desc);
create unique index if not exists sections_owner_lower_name_year_key on public.sections(created_by, lower(trim(name)), school_year);
create unique index if not exists subjects_owner_lower_code_key on public.subjects(created_by, lower(trim(code)));

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles for each row execute function public.set_updated_at();
drop trigger if exists sections_set_updated_at on public.sections;
create trigger sections_set_updated_at before update on public.sections for each row execute function public.set_updated_at();
drop trigger if exists subjects_set_updated_at on public.subjects;
create trigger subjects_set_updated_at before update on public.subjects for each row execute function public.set_updated_at();
drop trigger if exists teacher_assignments_set_updated_at on public.teacher_assignments;
create trigger teacher_assignments_set_updated_at before update on public.teacher_assignments for each row execute function public.set_updated_at();
drop trigger if exists student_enrollments_set_updated_at on public.student_enrollments;
create trigger student_enrollments_set_updated_at before update on public.student_enrollments for each row execute function public.set_updated_at();
drop trigger if exists grades_set_updated_at on public.grades;
create trigger grades_set_updated_at before update on public.grades for each row execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_role public.app_role;
  requested_active boolean;
begin
  requested_role := case
    when new.raw_app_meta_data ->> 'role' in ('admin', 'teacher', 'student')
      then (new.raw_app_meta_data ->> 'role')::public.app_role
    else 'teacher'::public.app_role
  end;
  requested_active := coalesce(new.raw_app_meta_data ? 'role', false);
  insert into public.profiles (id, role, full_name, email, student_number, active, must_change_password)
  values (
    new.id,
    requested_role,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, 'New user'), '@', 1)),
    case when requested_role <> 'student' then new.email else null end,
    case when requested_role = 'student' then nullif(new.raw_user_meta_data ->> 'student_number', '') else null end,
    requested_active,
    requested_role <> 'student'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_auth_user();

create or replace function public.current_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and active = true and must_change_password = false;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and active = true and must_change_password = false);
$$;

create or replace function public.teacher_can_view_student(target_student uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'teacher' and exists (
    select 1
    from public.student_enrollments enrollment
    join public.sections section on section.id = enrollment.section_id
    where enrollment.student_id = target_student and enrollment.active = true and section.created_by = auth.uid()
    union all
    select 1
    from public.grades grade_record
    where grade_record.student_id = target_student and grade_record.teacher_id = auth.uid()
  );
$$;

create or replace function public.student_can_view_section(target_section uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'student' and exists (
    select 1
    from public.student_enrollments
    where section_id = target_section and student_id = auth.uid() and active = true
    union all
    select 1
    from public.teacher_assignments assignment
    join public.grades grade_record on grade_record.assignment_id = assignment.id
    where assignment.section_id = target_section
      and grade_record.student_id = auth.uid()
      and grade_record.status = 'published'
  );
$$;

create or replace function public.student_can_view_subject(target_subject uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'student' and exists (
    select 1 from public.teacher_assignments assignment
    join public.grades grade_record on grade_record.assignment_id = assignment.id
    where assignment.subject_id = target_subject
      and grade_record.student_id = auth.uid()
      and grade_record.status = 'published'
  );
$$;

create or replace function public.student_can_view_assignment(target_assignment uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'student' and exists (
    select 1 from public.grades
    where assignment_id = target_assignment and student_id = auth.uid() and status = 'published'
  );
$$;

create or replace function public.teacher_owns_section(target_section uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'teacher'
    and exists (select 1 from public.sections where id = target_section and created_by = auth.uid());
$$;

create or replace function public.teacher_owns_subject(target_subject uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'teacher'
    and exists (select 1 from public.subjects where id = target_subject and created_by = auth.uid());
$$;

create or replace function public.teacher_owns_assignment(target_assignment uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() = 'teacher'
    and exists (select 1 from public.teacher_assignments where id = target_assignment and teacher_id = auth.uid() and active = true);
$$;

create or replace function public.guard_assignment_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  section_owner uuid;
  subject_owner uuid;
  section_grade text;
  subject_grade text;
  section_year text;
begin
  select created_by, grade_level, school_year into section_owner, section_grade, section_year
  from public.sections where id = new.section_id and active = true;
  if section_owner is null then raise exception 'The section is not active.'; end if;

  select created_by, grade_level into subject_owner, subject_grade
  from public.subjects where id = new.subject_id and active = true;
  if subject_owner is null then raise exception 'The subject is not active.'; end if;

  if section_owner <> subject_owner then raise exception 'The section and subject must have the same teacher owner.'; end if;
  if public.current_role() = 'teacher' and section_owner <> auth.uid() then raise exception 'You can only use your own section and subject.'; end if;
  if lower(trim(section_grade)) <> lower(trim(subject_grade)) then raise exception 'The section and subject grade levels must match.'; end if;

  new.teacher_id := section_owner;
  new.school_year := section_year;
  return new;
end;
$$;

drop trigger if exists assignments_guard_ownership on public.teacher_assignments;
create trigger assignments_guard_ownership before insert or update on public.teacher_assignments for each row execute function public.guard_assignment_ownership();

create or replace function public.create_teacher_class(
  p_section_name text,
  p_grade_level text,
  p_school_year text,
  p_subject_name text,
  p_subject_code text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid := auth.uid();
  v_section_name text := regexp_replace(trim(coalesce(p_section_name, '')), '\s+', ' ', 'g');
  v_grade_level text := regexp_replace(trim(coalesce(p_grade_level, '')), '\s+', ' ', 'g');
  v_school_year text := replace(replace(regexp_replace(trim(coalesce(p_school_year, '')), '\s+', '', 'g'), '-', '–'), '—', '–');
  v_subject_name text := regexp_replace(trim(coalesce(p_subject_name, '')), '\s+', ' ', 'g');
  v_requested_code text := upper(regexp_replace(trim(coalesce(p_subject_code, '')), '\s+', '', 'g'));
  v_code_base text;
  v_code text;
  v_counter integer := 2;
  v_section_id uuid;
  v_subject_id uuid;
  v_assignment_id uuid;
  v_existing_grade text;
begin
  if v_teacher_id is null or public.current_role() <> 'teacher' then
    raise exception 'Teacher access is required.';
  end if;
  if char_length(v_section_name) not between 1 and 120 then
    raise exception 'Enter a section name using 1 to 120 characters.';
  end if;
  if char_length(v_grade_level) not between 1 and 40 then
    raise exception 'Enter a grade level using 1 to 40 characters.';
  end if;
  if char_length(v_school_year) not between 4 and 30 then
    raise exception 'Enter a valid school year.';
  end if;
  if char_length(v_subject_name) not between 1 and 120 then
    raise exception 'Enter a subject name using 1 to 120 characters.';
  end if;
  if char_length(v_requested_code) > 30 then
    raise exception 'The subject code must be 30 characters or fewer.';
  end if;

  select id, grade_level into v_section_id, v_existing_grade
  from public.sections
  where created_by = v_teacher_id
    and lower(trim(name)) = lower(v_section_name)
    and replace(replace(regexp_replace(trim(school_year), '\s+', '', 'g'), '-', '–'), '—', '–') = v_school_year
  order by active desc, created_at asc
  limit 1;

  if v_section_id is not null then
    if lower(trim(v_existing_grade)) <> lower(v_grade_level) then
      raise exception 'This section already exists with grade level %. Use that grade level or choose another section name.', v_existing_grade;
    end if;
    update public.sections set active = true where id = v_section_id;
  else
    insert into public.sections (created_by, name, grade_level, school_year, active)
    values (v_teacher_id, v_section_name, v_grade_level, v_school_year, true)
    returning id into v_section_id;
  end if;

  select id into v_subject_id
  from public.subjects
  where created_by = v_teacher_id
    and lower(trim(name)) = lower(v_subject_name)
    and lower(trim(grade_level)) = lower(v_grade_level)
  order by active desc, created_at asc
  limit 1;

  if v_subject_id is not null then
    update public.subjects set active = true where id = v_subject_id;
  else
    if v_requested_code <> '' then
      if exists (
        select 1 from public.subjects
        where created_by = v_teacher_id and lower(trim(code)) = lower(v_requested_code)
      ) then
        raise exception 'That subject code is already used. Leave the code blank to create one automatically.';
      end if;
      v_code := v_requested_code;
    else
      v_code_base := upper(left(regexp_replace(v_subject_name, '[^[:alnum:]]', '', 'g'), 24));
      if v_code_base = '' then v_code_base := 'SUBJECT'; end if;
      v_code := v_code_base;
      while exists (
        select 1 from public.subjects
        where created_by = v_teacher_id and lower(trim(code)) = lower(v_code)
      ) loop
        v_code := left(v_code_base, 27) || v_counter::text;
        v_counter := v_counter + 1;
      end loop;
    end if;

    insert into public.subjects (created_by, code, name, grade_level, active)
    values (v_teacher_id, v_code, v_subject_name, v_grade_level, true)
    returning id into v_subject_id;
  end if;

  insert into public.teacher_assignments (teacher_id, section_id, subject_id, school_year, active)
  values (v_teacher_id, v_section_id, v_subject_id, v_school_year, true)
  on conflict on constraint teacher_assignments_unique_key
  do update set active = true, updated_at = now()
  returning id into v_assignment_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    v_teacher_id,
    'teacher_class_saved',
    'teacher_assignment',
    v_assignment_id,
    jsonb_build_object('section_id', v_section_id, 'subject_id', v_subject_id, 'school_year', v_school_year)
  );

  return v_assignment_id;
end;
$$;

create or replace function public.remove_teacher_class(p_assignment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teacher_id uuid := auth.uid();
  v_assignment public.teacher_assignments%rowtype;
begin
  if v_teacher_id is null or public.current_role() <> 'teacher' then
    raise exception 'Teacher access is required.';
  end if;

  select * into v_assignment
  from public.teacher_assignments
  where id = p_assignment_id and teacher_id = v_teacher_id
  for update;

  if not found then raise exception 'This class was not found in your account.'; end if;
  if exists (select 1 from public.grades where assignment_id = p_assignment_id) then
    raise exception 'This class has grade records and cannot be removed.';
  end if;

  update public.teacher_assignments set active = false where id = p_assignment_id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id)
  values (v_teacher_id, 'teacher_class_removed', 'teacher_assignment', p_assignment_id);
end;
$$;

create or replace function public.guard_grade_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owned_assignment public.teacher_assignments%rowtype;
begin
  select * into owned_assignment from public.teacher_assignments where id = new.assignment_id and active = true;
  if not found then raise exception 'The class and subject is not active.'; end if;
  new.teacher_id := owned_assignment.teacher_id;
  if public.current_role() = 'teacher' and owned_assignment.teacher_id <> auth.uid() then
    raise exception 'You can only manage grades for your own class and subject.';
  end if;
  if not exists (
    select 1 from public.student_enrollments
    where student_id = new.student_id
      and section_id = owned_assignment.section_id
      and school_year = owned_assignment.school_year
      and active = true
  ) then
    if tg_op = 'UPDATE' then
      if old.student_id <> new.student_id or old.assignment_id <> new.assignment_id then
        raise exception 'The student is not enrolled in this section.';
      end if;
    else
      raise exception 'The student is not enrolled in this section.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists grades_guard_ownership on public.grades;
create trigger grades_guard_ownership before insert or update on public.grades for each row execute function public.guard_grade_ownership();

create or replace function public.complete_password_change()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set must_change_password = false where id = auth.uid() and active = true;
  if not found then raise exception 'Active profile not found.'; end if;
end;
$$;

create or replace function public.enroll_student_by_number(p_student_number text, p_section_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  target_student uuid;
  target_year text;
  enrollment_id uuid;
begin
  if public.current_role() <> 'teacher' then raise exception 'Teacher access is required.'; end if;
  select school_year into target_year from public.sections where id = p_section_id and created_by = auth.uid() and active = true;
  if target_year is null then raise exception 'The section is not owned by this teacher.'; end if;
  select id into target_student from public.profiles where lower(trim(student_number)) = lower(trim(p_student_number)) and role = 'student' and active = true;
  if target_student is null then raise exception 'No active student account matches that Student ID/LRN.'; end if;
  insert into public.student_enrollments (student_id, section_id, school_year, created_by, active)
  values (target_student, p_section_id, target_year, auth.uid(), true)
  on conflict (student_id, section_id, school_year)
  do update set active = true, created_by = auth.uid(), updated_at = now()
  returning id into enrollment_id;
  return enrollment_id;
end;
$$;

create or replace function public.record_student_login_failure(
  p_profile_id uuid,
  p_max_attempts integer default 5,
  p_lock_minutes integer default 15
)
returns table(is_locked boolean, attempts_remaining integer, lock_expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  current_attempts integer;
  current_lock timestamptz;
  next_attempts integer;
begin
  select failed_login_attempts, locked_until into current_attempts, current_lock
  from public.profiles
  where id = p_profile_id and role = 'student'
  for update;

  if not found then raise exception 'Student profile not found.'; end if;
  if current_lock is not null and current_lock > now() then
    is_locked := true;
    attempts_remaining := 0;
    lock_expires_at := current_lock;
    return next;
    return;
  end if;

  next_attempts := coalesce(current_attempts, 0) + 1;
  if next_attempts >= greatest(p_max_attempts, 1) then
    update public.profiles
      set failed_login_attempts = 0,
          locked_until = now() + make_interval(mins => greatest(p_lock_minutes, 1))
      where id = p_profile_id
      returning locked_until into lock_expires_at;
    is_locked := true;
    attempts_remaining := 0;
  else
    update public.profiles
      set failed_login_attempts = next_attempts,
          locked_until = null
      where id = p_profile_id;
    is_locked := false;
    attempts_remaining := greatest(p_max_attempts, 1) - next_attempts;
    lock_expires_at := null;
  end if;
  return next;
end;
$$;

create or replace function public.promote_user_to_admin(target_email text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  target_id uuid;
begin
  select id into target_id from auth.users where lower(email) = lower(trim(target_email));
  if target_id is null then raise exception 'Authentication user not found.'; end if;
  update auth.users
    set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
    where id = target_id;
  update public.profiles set role = 'admin', student_number = null, email = trim(target_email), must_change_password = false, active = true where id = target_id;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.guard_assignment_ownership() from public, anon, authenticated;
revoke all on function public.create_teacher_class(text, text, text, text, text) from public, anon;
revoke all on function public.remove_teacher_class(uuid) from public, anon;
revoke all on function public.guard_grade_ownership() from public, anon, authenticated;
revoke all on function public.promote_user_to_admin(text) from public, anon, authenticated;
revoke all on function public.record_student_login_failure(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.record_student_login_failure(uuid, integer, integer) to service_role;

revoke all on function public.current_role() from public, anon;
revoke all on function public.is_admin() from public, anon;
revoke all on function public.teacher_can_view_student(uuid) from public, anon;
revoke all on function public.student_can_view_section(uuid) from public, anon;
revoke all on function public.student_can_view_subject(uuid) from public, anon;
revoke all on function public.student_can_view_assignment(uuid) from public, anon;
revoke all on function public.teacher_owns_section(uuid) from public, anon;
revoke all on function public.teacher_owns_subject(uuid) from public, anon;
revoke all on function public.teacher_owns_assignment(uuid) from public, anon;
revoke all on function public.complete_password_change() from public, anon;
revoke all on function public.enroll_student_by_number(text, uuid) from public, anon;

grant execute on function public.current_role() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.teacher_can_view_student(uuid) to authenticated;
grant execute on function public.student_can_view_section(uuid) to authenticated;
grant execute on function public.student_can_view_subject(uuid) to authenticated;
grant execute on function public.student_can_view_assignment(uuid) to authenticated;
grant execute on function public.teacher_owns_section(uuid) to authenticated;
grant execute on function public.teacher_owns_subject(uuid) to authenticated;
grant execute on function public.teacher_owns_assignment(uuid) to authenticated;
grant execute on function public.create_teacher_class(text, text, text, text, text) to authenticated;
grant execute on function public.remove_teacher_class(uuid) to authenticated;
grant execute on function public.complete_password_change() to authenticated;
grant execute on function public.enroll_student_by_number(text, uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.sections enable row level security;
alter table public.subjects enable row level security;
alter table public.teacher_assignments enable row level security;
alter table public.student_enrollments enable row level security;
alter table public.grades enable row level security;
alter table public.school_settings enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists profiles_select_allowed on public.profiles;
create policy profiles_select_allowed on public.profiles for select to authenticated using (
  id = auth.uid()
  or public.is_admin()
  or (public.current_role() = 'teacher' and role = 'student' and public.teacher_can_view_student(id))
);
drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists sections_select_allowed on public.sections;
create policy sections_select_allowed on public.sections for select to authenticated using (
  public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()) or public.student_can_view_section(id)
);
drop policy if exists sections_teacher_insert on public.sections;
create policy sections_teacher_insert on public.sections for insert to authenticated with check (public.current_role() = 'teacher' and created_by = auth.uid());
drop policy if exists sections_teacher_update on public.sections;
create policy sections_teacher_update on public.sections for update to authenticated using ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin()) with check ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin());
drop policy if exists sections_teacher_delete on public.sections;
create policy sections_teacher_delete on public.sections for delete to authenticated using ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin());

drop policy if exists subjects_select_allowed on public.subjects;
create policy subjects_select_allowed on public.subjects for select to authenticated using (
  public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()) or public.student_can_view_subject(id)
);
drop policy if exists subjects_teacher_insert on public.subjects;
create policy subjects_teacher_insert on public.subjects for insert to authenticated with check (public.current_role() = 'teacher' and created_by = auth.uid());
drop policy if exists subjects_teacher_update on public.subjects;
create policy subjects_teacher_update on public.subjects for update to authenticated using ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin()) with check ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin());
drop policy if exists subjects_teacher_delete on public.subjects;
create policy subjects_teacher_delete on public.subjects for delete to authenticated using ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin());

drop policy if exists assignments_select_allowed on public.teacher_assignments;
create policy assignments_select_allowed on public.teacher_assignments for select to authenticated using (
  public.is_admin() or (public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.student_can_view_assignment(id)
);
drop policy if exists assignments_teacher_insert on public.teacher_assignments;
create policy assignments_teacher_insert on public.teacher_assignments for insert to authenticated with check (
  public.current_role() = 'teacher' and teacher_id = auth.uid()
);
drop policy if exists assignments_teacher_update on public.teacher_assignments;
create policy assignments_teacher_update on public.teacher_assignments for update to authenticated using ((public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.is_admin()) with check ((public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.is_admin());
drop policy if exists assignments_teacher_delete on public.teacher_assignments;
create policy assignments_teacher_delete on public.teacher_assignments for delete to authenticated using ((public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.is_admin());

drop policy if exists enrollments_select_allowed on public.student_enrollments;
create policy enrollments_select_allowed on public.student_enrollments for select to authenticated using (
  public.is_admin()
  or (public.current_role() = 'student' and student_id = auth.uid())
  or (public.current_role() = 'teacher' and created_by = auth.uid())
  or public.teacher_owns_section(section_id)
);
drop policy if exists enrollments_teacher_insert on public.student_enrollments;
create policy enrollments_teacher_insert on public.student_enrollments for insert to authenticated with check (
  public.current_role() = 'teacher' and created_by = auth.uid()
  and public.teacher_owns_section(section_id)
);
drop policy if exists enrollments_teacher_update on public.student_enrollments;
create policy enrollments_teacher_update on public.student_enrollments for update to authenticated using (
  public.is_admin() or (public.current_role() = 'teacher' and public.teacher_owns_section(section_id))
) with check (
  public.is_admin() or (public.current_role() = 'teacher' and public.teacher_owns_section(section_id))
);
drop policy if exists enrollments_teacher_delete on public.student_enrollments;
create policy enrollments_teacher_delete on public.student_enrollments for delete to authenticated using ((public.current_role() = 'teacher' and created_by = auth.uid()) or public.is_admin());

drop policy if exists grades_select_allowed on public.grades;
create policy grades_select_allowed on public.grades for select to authenticated using (
  public.is_admin()
  or (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or (public.current_role() = 'student' and student_id = auth.uid() and status = 'published')
);
drop policy if exists grades_teacher_insert on public.grades;
create policy grades_teacher_insert on public.grades for insert to authenticated with check (
  (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or public.is_admin()
);
drop policy if exists grades_teacher_update on public.grades;
create policy grades_teacher_update on public.grades for update to authenticated using ((public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.is_admin()) with check ((public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.is_admin());
drop policy if exists grades_teacher_delete on public.grades;
create policy grades_teacher_delete on public.grades for delete to authenticated using ((public.current_role() = 'teacher' and teacher_id = auth.uid()) or public.is_admin());

drop policy if exists settings_select_authenticated on public.school_settings;
create policy settings_select_authenticated on public.school_settings for select to authenticated using (public.current_role() is not null);
drop policy if exists settings_admin_write on public.school_settings;
create policy settings_admin_write on public.school_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists audit_admin_select on public.audit_logs;
create policy audit_admin_select on public.audit_logs for select to authenticated using (public.is_admin());

revoke all on public.profiles from anon, authenticated;
revoke all on public.sections from anon, authenticated;
revoke all on public.subjects from anon, authenticated;
revoke all on public.teacher_assignments from anon, authenticated;
revoke all on public.student_enrollments from anon, authenticated;
revoke all on public.grades from anon, authenticated;
revoke all on public.school_settings from anon, authenticated;
revoke all on public.audit_logs from anon, authenticated;

grant select (id, created_by, role, full_name, email, student_number, active, must_change_password, created_at, updated_at) on public.profiles to authenticated;
grant select, insert, update, delete on table public.sections to authenticated;
grant select, insert, update, delete on table public.subjects to authenticated;
grant select, insert, update, delete on table public.teacher_assignments to authenticated;
grant select on public.student_enrollments to authenticated;
grant update (active) on public.student_enrollments to authenticated;
-- PostgREST requires table-level mutation privileges. RLS policies above still
-- restrict teachers to their own grade rows and students to their own published rows.
grant select, insert, update, delete on table public.grades to authenticated;
grant select on public.school_settings to authenticated;
grant update (school_name, passing_grade) on public.school_settings to authenticated;
grant select on public.audit_logs to authenticated;

grant all privileges on public.profiles to service_role;
grant all privileges on public.sections to service_role;
grant all privileges on public.subjects to service_role;
grant all privileges on public.teacher_assignments to service_role;
grant all privileges on public.student_enrollments to service_role;
grant all privileges on public.grades to service_role;
grant all privileges on public.school_settings to service_role;
grant all privileges on public.audit_logs to service_role;

-- FIRST ADMINISTRATOR
-- 1. In Supabase Dashboard > Authentication > Users, create an email/password user.
--    The trigger keeps this unassigned account inactive until it is promoted.
-- 2. Then run this line separately in SQL Editor with the real email:
-- select public.promote_user_to_admin('administrator@school.edu.ph');
