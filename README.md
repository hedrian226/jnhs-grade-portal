# JNHS Grade Portal

JNHS Grade Portal is a separated administrator, teacher, and student grade portal for Jaen National High School. The interface is plain HTML/CSS/JavaScript, Supabase provides authentication and the PostgreSQL database, and Vercel hosts both the static pages and protected server functions.

## Access model

| Role | Sign-in | Can access | Cannot access |
|---|---|---|---|
| Administrator | Email + password | Create/reset/deactivate teacher accounts, teacher XLSX import, printable teacher password slips, and the security log | Student creation and teacher classroom work are not exposed in the Admin Portal UI |
| Teacher | School email + private password | Add classes, manually create students or import them from XLSX, issue student PINs, and manage enrollments and grades owned by that teacher | Other teachers' classes, students, enrollments, grades, or unassigned student lists |
| Student | Student ID/LRN + generated 6-digit PIN | Only that student's published grades | Draft grades, another student's record, teacher tools, or account lists |

Privacy does not depend on having separate HTML pages. Supabase Row Level Security (RLS) enforces these rules on every database request, even if someone tries to bypass the interface.

## Student credential design

- A teacher creates a student manually or imports students from `.xlsx` into one of that teacher's sections.
- If the Student ID already exists with the same name, the account is reused and enrolled rather than duplicated.
- The server automatically generates a 6-digit PIN and displays it for printing.
- An HMAC-SHA-256 hash is used to verify student sign-in. A separate AES-256-GCM encrypted copy allows the creating teacher to export the existing PIN through the protected server function.
- The encrypted PIN column is never granted to the browser-facing Supabase role. Decryption happens only on the protected Vercel server after teacher ownership is verified.
- Students are not forced to change the PIN.
- Five failed attempts lock the account for 15 minutes. The database records failures atomically so simultaneous requests cannot bypass the counter.
- A random internal Supabase password exists only to support authentication infrastructure. It is never shown or used by a student.
- The teacher who created the student can generate a replacement PIN. The previous PIN stops working immediately.
- From **My enrolled students**, the creating teacher can select one section and export the existing PIN list as `.xlsx` without changing any PIN.
- PINs created before encrypted storage was enabled become exportable after the student successfully signs in once. If the old PIN is unavailable, reset it once; that replacement can then be exported repeatedly without another reset.

Student PINs do not need to be globally different because the complete credential is **Student ID/LRN + PIN**. Each PIN is generated with a cryptographically secure random number generator.

## What teachers configure

Nothing is preloaded or hardcoded. Each teacher:

1. Adds a class in one form by entering its section, grade level, school year, and subject. The portal creates or reuses the section and subject and connects them automatically.
2. Creates students manually, imports a student `.xlsx` list, or enrolls an existing Student ID/LRN.
3. Enters grades manually or imports an `.xlsx` gradebook, then publishes grades when students should see them.

The database still stores the section and subject separately for correct ownership and reporting, but the teacher does not have to connect them manually. A teacher cannot use records owned by another teacher. The Teacher Portal uses larger controls, plain-language labels, examples, visible Draft/Published explanations, and a next-step button without changing existing accounts or data.

## Deploy to Supabase, GitHub, and Vercel

### 1. Create and configure Supabase

1. Create a new Supabase project.
2. Open **SQL Editor**, paste the complete contents of `supabase/schema.sql`, and run it once.
3. In **Authentication > Providers**, keep Email enabled for administrator and teacher login.
4. Disable public user sign-ups in the Supabase authentication settings. Accounts must be created through the protected administrator or teacher workflows.
5. In **Authentication > Users**, create the first administrator's email/password user.
6. Return to SQL Editor and run the following with the same email:

```sql
select public.promote_user_to_admin('administrator@school.edu.ph');
```

The initial unassigned user remains inactive until this promotion succeeds.

For the current upgrade, run `supabase/run_this_update.sql` once. It installs the simple one-form class workflow, existing-PIN export storage, and the grade and enrollment permission fixes without deleting existing accounts, classes, students, or grades. Older specialized migration files remain in the repository for reference. Do not rerun the full schema for an upgrade.

### 2. Prepare the server secrets

Copy `.env.example` to `.env.local` for local development. Obtain the URL, anon key, and service-role key from the Supabase project settings. Generate a new PIN hashing secret, for example:

```bash
openssl rand -hex 32
```

Never place `SUPABASE_SERVICE_ROLE_KEY` or `STUDENT_PIN_SECRET` in HTML, browser JavaScript, GitHub commits, screenshots, or variables whose names begin with `NEXT_PUBLIC_`. The anon key is intentionally returned to the browser; RLS is what makes it safe.

### 3. Upload to GitHub

From this project folder:

```bash
git init
git add .
git commit -m "Initial secure JNHS grade portal"
git branch -M main
git remote add origin https://github.com/YOUR_ACCOUNT/YOUR_REPOSITORY.git
git push -u origin main
```

`index.html` is included at the repository root, so the root Vercel URL opens the role selector. The three role portals remain separate HTML files.

GitHub stores and versions the source code. Do **not** use GitHub Pages for the live portal: GitHub Pages cannot run the protected `/api` functions or safely hold server secrets. Vercel is the live host.

### 4. Deploy with Vercel

1. In Vercel, choose **Add New Project** and import the GitHub repository.
2. Leave the framework preset as **Other** and the root directory as the repository root.
3. Add these Production environment variables exactly:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `STUDENT_PIN_SECRET`
4. Deploy.
5. Add the final Vercel/custom domain as the Supabase **Site URL**.
6. Do not connect Preview deployments to the live school database. Use a separate Supabase test project for previews.

Vercel will install `@supabase/supabase-js` for the server functions. Static pages are served directly, and `/api/*` runs only on the server.

## Local QA

Install dependencies and run Vercel's local environment:

```bash
npm install
npx vercel dev
```

Run the included static QA checks:

```bash
npm test
```

Opening an HTML file directly with `file://` will not provide `/api/config`; use `vercel dev` for a working local login.

## XLSX formats

Administrator teacher import accepts up to 500 rows and requires:

| Full Name | Email |
|---|---|
| Required | Required |

Teacher student import accepts up to 500 rows, requires the teacher to select a destination section, and uses:

| Full Name | Student ID |
|---|---|
| Required | Required |

Grade import accepts up to 2,000 rows and requires: `Student ID`, `Section`, `Subject`, `Quarter`, and `Grade`. `Status` is optional and defaults to `draft`. Format Student ID/LRN cells as **Text** in Excel when leading zeroes must be preserved.

The application intentionally supports `.xlsx` only; CSV import/export is not included.

## Before real student data is added

- Test one administrator, two teachers, and two students in a separate Supabase test project.
- Verify Teacher A cannot query or see Teacher B's section, subject, enrollment, or grade.
- Verify a student sees only their own **published** grades and no drafts.
- Verify five wrong PINs produce a 15-minute lock and the creating teacher's PIN reset clears the lock.
- Print and distribute credential slips privately; clear them from the screen afterward.
- Enable Supabase backups appropriate to the school's retention policy.
- Configure Vercel Firewall/rate limiting for `/api/student-login` to reduce automated lockout abuse.
- Restrict access to the Supabase and Vercel projects with staff MFA and the fewest necessary project members.
- Complete a Data Privacy Act review and obtain school approval before storing real learner records.

## Important operational notes

- Never edit RLS policies casually or use the service-role key in front-end code.
- Deactivation and required teacher password changes are enforced by RLS, so an already-open session loses academic access immediately.
- Losing `STUDENT_PIN_SECRET` makes existing student PINs unverifiable. Store it in an approved password manager and secure backup.
- Changing `STUDENT_PIN_SECRET` requires the teachers who created the students to reset every student PIN.
- The security log records account creation, credential resets, PIN-list exports, activation changes, and student lockouts; it never stores generated passwords or PINs.
- Teacher password recovery is administrator-assisted. Student PIN recovery is handled by the teacher who created the account.
