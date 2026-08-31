-- Run once in Supabase SQL Editor if saving a grade shows:
-- new row violates row-level security policy for table "grades"
--
-- The BEFORE trigger below is the source of truth for grade ownership. It:
-- 1. accepts only an active Class & Subject,
-- 2. replaces teacher_id with that Class & Subject's real teacher, and
-- 3. verifies that the student is actively enrolled in its section.
--
-- The RLS policy then permits the row only when that real teacher is the
-- signed-in teacher. A teacher therefore cannot save a grade in another
-- teacher's Class & Subject, even by changing the browser request.

begin;

alter table public.grades enable row level security;
grant select, insert, update, delete on table public.grades to authenticated;

create or replace function public.guard_grade_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owned_assignment public.teacher_assignments%rowtype;
begin
  select * into owned_assignment
  from public.teacher_assignments
  where id = new.assignment_id and active = true;

  if not found then
    raise exception 'The class and subject is not active.';
  end if;

  new.teacher_id := owned_assignment.teacher_id;

  if public.current_role() = 'teacher' and owned_assignment.teacher_id <> auth.uid() then
    raise exception 'You can only manage grades for your own class and subject.';
  end if;

  if not exists (
    select 1
    from public.student_enrollments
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

revoke all on function public.guard_grade_ownership() from public, anon, authenticated;

drop trigger if exists grades_guard_ownership on public.grades;
create trigger grades_guard_ownership
before insert or update on public.grades
for each row execute function public.guard_grade_ownership();

drop policy if exists grades_teacher_insert on public.grades;
create policy grades_teacher_insert
on public.grades
for insert
to authenticated
with check (
  (public.current_role() = 'teacher' and teacher_id = auth.uid())
  or public.is_admin()
);

commit;

select 'Grade saving is ready.' as result;
