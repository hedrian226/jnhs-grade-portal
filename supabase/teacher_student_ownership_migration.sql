-- Run once in Supabase SQL Editor when upgrading an existing JNHS Grade Portal database.
-- This records which teacher created each student account.

alter table public.profiles add column if not exists created_by uuid;

do $$ begin
  alter table public.profiles
    add constraint profiles_created_by_fkey
    foreign key (created_by) references public.profiles(id) on delete set null;
exception when duplicate_object then null;
end $$;

create index if not exists profiles_created_by_idx on public.profiles(created_by);

create unique index if not exists profiles_student_number_normalized_key
  on public.profiles (lower(trim(student_number)))
  where role = 'student' and student_number is not null;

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

revoke all on function public.enroll_student_by_number(text, uuid) from public, anon;
grant execute on function public.enroll_student_by_number(text, uuid) to authenticated;

grant select (created_by) on public.profiles to authenticated;

select 'Teacher student-account ownership is ready.' as result;
