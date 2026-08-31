-- Run once in Supabase SQL Editor if adding a section or subject shows:
-- new row violates row-level security policy
--
-- This removes stale policies from older versions and rebuilds the complete
-- teacher-owned access rules for Sections, Subjects, and Class & Subject.

begin;

alter table public.sections enable row level security;
alter table public.subjects enable row level security;
alter table public.teacher_assignments enable row level security;

grant select, insert, update, delete on table public.sections to authenticated;
grant select, insert, update, delete on table public.subjects to authenticated;
grant select, insert, update, delete on table public.teacher_assignments to authenticated;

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
  select created_by, grade_level, school_year
    into section_owner, section_grade, section_year
  from public.sections
  where id = new.section_id and active = true;
  if section_owner is null then raise exception 'The section is not active.'; end if;

  select created_by, grade_level
    into subject_owner, subject_grade
  from public.subjects
  where id = new.subject_id and active = true;
  if subject_owner is null then raise exception 'The subject is not active.'; end if;

  if section_owner <> subject_owner then
    raise exception 'The section and subject must have the same teacher owner.';
  end if;
  if public.current_role() = 'teacher' and section_owner <> auth.uid() then
    raise exception 'You can only use your own section and subject.';
  end if;
  if lower(trim(section_grade)) <> lower(trim(subject_grade)) then
    raise exception 'The section and subject grade levels must match.';
  end if;

  new.teacher_id := section_owner;
  new.school_year := section_year;
  return new;
end;
$$;

revoke all on function public.guard_assignment_ownership() from public, anon, authenticated;

drop trigger if exists assignments_guard_ownership on public.teacher_assignments;
create trigger assignments_guard_ownership
before insert or update on public.teacher_assignments
for each row execute function public.guard_assignment_ownership();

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

  select id, grade_level
    into v_section_id, v_existing_grade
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

  select id
    into v_subject_id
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

revoke all on function public.create_teacher_class(text, text, text, text, text) from public, anon;
revoke all on function public.remove_teacher_class(uuid) from public, anon;
grant execute on function public.create_teacher_class(text, text, text, text, text) to authenticated;
grant execute on function public.remove_teacher_class(uuid) to authenticated;

do $$
declare
  policy_row record;
begin
  for policy_row in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('sections', 'subjects', 'teacher_assignments')
  loop
    execute format('drop policy if exists %I on %I.%I', policy_row.policyname, policy_row.schemaname, policy_row.tablename);
  end loop;
end;
$$;

create policy sections_select_allowed
on public.sections for select to authenticated
using (
  public.is_admin()
  or (public.current_role() = 'teacher' and created_by = auth.uid())
  or public.student_can_view_section(id)
);

create policy sections_teacher_insert
on public.sections for insert to authenticated
with check (public.current_role() = 'teacher' and created_by = auth.uid());

create policy sections_teacher_update
on public.sections for update to authenticated
using (public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()))
with check (public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()));

create policy sections_teacher_delete
on public.sections for delete to authenticated
using (public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()));

create policy subjects_select_allowed
on public.subjects for select to authenticated
using (
  public.is_admin()
  or (public.current_role() = 'teacher' and created_by = auth.uid())
  or public.student_can_view_subject(id)
);

create policy subjects_teacher_insert
on public.subjects for insert to authenticated
with check (public.current_role() = 'teacher' and created_by = auth.uid());

create policy subjects_teacher_update
on public.subjects for update to authenticated
using (public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()))
with check (public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()));

create policy subjects_teacher_delete
on public.subjects for delete to authenticated
using (public.is_admin() or (public.current_role() = 'teacher' and created_by = auth.uid()));

create policy assignments_select_allowed
on public.teacher_assignments for select to authenticated
using (
  public.is_admin()
  or (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or public.student_can_view_assignment(id)
);

create policy assignments_teacher_insert
on public.teacher_assignments for insert to authenticated
with check (public.current_role() = 'teacher' and teacher_id = auth.uid());

create policy assignments_teacher_update
on public.teacher_assignments for update to authenticated
using (public.is_admin() or (public.current_role() = 'teacher' and teacher_id = auth.uid()))
with check (public.is_admin() or (public.current_role() = 'teacher' and teacher_id = auth.uid()));

create policy assignments_teacher_delete
on public.teacher_assignments for delete to authenticated
using (public.is_admin() or (public.current_role() = 'teacher' and teacher_id = auth.uid()));

commit;

notify pgrst, 'reload schema';

select 'Teacher class setup is ready.' as result;
