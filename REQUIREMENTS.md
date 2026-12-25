# ITExams: requirements

A web portal for written and MCQ exams where the users set the questions. In written exams they also mark each other.

Status (2026-12-25): approved by the owner. First version built.

Items marked **[asked]** came from the project owner. Items marked **[approved]** filled a gap and the owner approved them. New ideas start as **[proposed]**.

## Stack

- Backend: NestJS **[asked]**
- Frontend: React **[asked]**
- Database: remote MongoDB **[asked]**
- Files: a private Vercel Blob store. Browsers upload to it directly, because Vercel limits requests to 4.5 MB **[asked]**
- Hosting: Vercel, deployed from a Git repository **[asked]**

## Roles

**Admin** (the owner raised the need for one; the duties are **[approved]**)
- Creates user accounts
- Creates and edits exams: details, total marks, schedule and deadlines
- Can attach a PDF or images to an exam's instructions. **[asked]** They become one PDF that every user can open as soon as the exam is saved. **[proposed]**
- Can see all submissions and marks
- Resets forgotten passwords, because there is no email **[proposed]**
- Does not take part in exams, because the admin sees every question and mark. An owner who wants to sit exams uses a second, normal account. **[proposed]**

**User**
- Logs in and sees upcoming exams with schedules and details **[asked]**
- Submits questions, submits an answer script, and marks other users' scripts **[asked]**
- Sees their own final mark and the leaderboard **[asked]**
- Sees on the exam list who has sent questions or answers for each exam **[asked]**, by name, and whether their own are still missing **[proposed]**

## Exam types

The admin picks the type when creating an exam, and it cannot change afterwards. **[asked]**
- **Written**: features 1 to 4 below.
- **MCQ**: feature 5 below.

Exams are titled automatically in the order they are created: IT Exam-0001, IT Exam-0002 and so on. Written and MCQ exams are numbered separately, so each type has its own IT Exam-0001. **[asked]**

## Exam timeline

Each exam has these times, in this order:

| Time | What happens |
|---|---|
| Question deadline | Question uploads close **[asked]** |
| Exam start | The merged question PDF opens to all users **[approved]** |
| Answer deadline | Answer uploads close and marking opens **[approved]** |
| Marking deadline | Mark submission closes **[asked]**; results appear **[approved]** |

The server enforces every deadline using its own clock. Times are stored in UTC and shown in the user's local time. **[approved]**

## Features

### 1. Question submission
- Before the question deadline, each user uploads questions as a PDF or images. **[asked]**
- Users can also type questions with rich text: bold, italic, underline, headings and lists. **[asked]** The text becomes pages of the PDF, and the editable text is kept only on the device where it was typed. **[proposed]**
- All submissions for an exam are merged into one PDF. For now this is a plain merge, with no editing or selection. **[asked]**
- A user can replace their upload until the deadline. **[approved]**
- The merged PDF stays hidden until the exam starts. Users still know the questions they wrote. **[approved]**

### 2. Taking the exam
- Users open the merged question PDF and write their answers by hand. **[asked]**
- They submit the answer script in one of two ways **[asked]**:
  - upload a PDF or DOC/DOCX file
  - take photos with the camera, which the portal turns into one PDF
- Photo pages can be reordered, removed and retaken before submitting. **[approved]**
- A script can be replaced until the answer deadline. **[approved]**
- DOC/DOCX files are kept as uploaded and downloaded by markers, not converted to PDF. **[approved]**

### 3. Marking
- Every submitted script is shown to all other users, who mark it and submit the mark. **[asked]**
- Nobody can mark their own script. **[approved]**
- Each marker gives one mark per script, from 0 to the exam's total. It can be changed until the marking deadline. **[approved]**
- Marker names are hidden from users but visible to the admin. **[approved]**

### 4. Results and leaderboard
- Final mark = average of the marks received from other users. **[asked]**
- If some users do not mark, the average uses only the marks received. A script with no marks shows "Not marked" and has no position. **[approved]**
- The leaderboard shows positions. **[asked]** There is one per exam, and equal marks share a position. **[approved]**
- Marks and positions stay hidden until the marking deadline. **[approved]**

### 5. MCQ exams
- Before the question deadline, each user writes MCQ questions in the portal. They are merged automatically into one exam. **[asked]**
- A user can also paste questions as JSON. The page shows a sample and a preview before adding them. **[asked]**
- Each question has four options and one correct option. A user can set 1 to 100 questions and change them until the deadline. **[proposed]**
- Users answer on screen. Each choice is saved as it is made and can be changed until the answer deadline. **[proposed]**
- Marking is automatic, so there is no marking deadline. Results, the leaderboard and the correct answers open at the answer deadline. **[proposed]**
- Everyone answers every question, including the ones they wrote. **[asked]**
- A user submits their answers with a button. **[asked]** The exam list then shows them as submitted. Answers can still change until the deadline, and count even if the button was never pressed. **[proposed]**
- The admin can turn question shuffling on or off for each MCQ exam. **[asked]** Each user then gets their own order, which stays the same on every visit. It is off by default, and the order of the four options does not change. **[proposed]**
- The admin sets negative marks for each MCQ exam, 0.25 by default. **[asked]** It is what a wrong answer loses when a right answer is worth 1, from 0 to 1. Unanswered questions lose nothing, and a user can clear an answer. **[proposed]**
- Final mark = (right answers - wrong answers x negative marks) / all questions x total marks. It can be below 0. **[proposed]**

### 6. File cleanup
- A daily job deletes question PDFs and answer scripts one month old. **[asked]** Instruction files go at the same time. **[proposed]**
- The month is 30 days counted from the exam's marking deadline, so files are never deleted while an exam still needs them. **[proposed]**
- Marks, positions, the leaderboard and MCQ exams are kept. **[proposed]**
- Uploads that were started but never submitted are deleted after a day. **[proposed]**

## Data

All **[approved]**.

| Collection | Main fields |
|---|---|
| users | name, login, password hash, role |
| exams | type, title, details, total marks, negative marks, shuffle, the four times, instructions file |
| questions | exam, user, files; one per user per exam |
| answers | exam, user, file; one per user per exam |
| marks | answer, marker, mark; one per marker per answer |
| pendingUploads | file path, exam, user; removed once submitted |
| loginAttempts | address and login, count; removed after 15 minutes |
| counters | the last exam number used for each type |
| mcqSets | exam, user, questions with options and correct option; one per user per exam |
| mcqAnswers | exam, user, choices, submitted; one per user per exam |

Averages, MCQ marks and positions are calculated, not stored.

## Security and reliability

All **[approved]**.

- Passwords are hashed. Every API route except login requires a logged-in user, and admin routes require the admin role.
- The server checks access on every file download, including whether that file is open yet.
- Uploads are checked by actual file content as well as type, and each submission is limited to 50 MB.
- After 10 wrong passwords from one address, that login is blocked for that address for 15 minutes.
- PDFs that cannot be read or are password-protected are rejected at upload, so one bad file cannot break the merge.
- The MongoDB connection string and login secret live in `.env`, which is never committed.
- Photos are taken with the phone's own camera, opened from a file input. A live camera view inside the page would work only over HTTPS.

## Not in the first version

Typed answers, pictures in MCQ questions, question selection or editing, email or SMS notifications, live proctoring, native mobile apps. **[approved]**

## Decided

- Users are a small group who trust each other. The admin creates the accounts.
- Each exam has one marking deadline, and each marker gives one total mark per script.

## Open questions

1. **Is an overall leaderboard across all exams needed**, as well as one per exam?
