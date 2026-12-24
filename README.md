# ITExams

Users set the questions and sit the exam. Written exams are marked by the other users, MCQ exams automatically. See [REQUIREMENTS.md](REQUIREMENTS.md).

## Run on your computer

Needs Node 22, a MongoDB database and a private Vercel Blob store.

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in.
3. `npm run build`
4. `npm start`, then open http://localhost:3000 and log in with `ADMIN_LOGIN` and `ADMIN_PASSWORD`.

The admin creates accounts under People. To sit exams yourself, create a second account for yourself there.

## Deploy to Vercel (no CLI)

1. Push this folder to a private GitHub repository.
2. In MongoDB Atlas, under Network Access, allow `0.0.0.0/0`. Use a strong database password.
3. On vercel.com choose Add New > Project and import the repository. Keep the detected settings.
4. Before deploying, add `MONGODB_URI`, `JWT_SECRET`, `ADMIN_LOGIN`, `ADMIN_PASSWORD` and `CRON_SECRET` for Production only.
5. The first deploy cannot start without storage. In the project's Storage tab create a **Blob** store with access **Private**, tick **Add a read-write token env var to this connection**, and connect it to Production only.
6. Redeploy from the Deployments tab.

`vercel.json` schedules the cleanup job daily at 20:00 UTC. It deletes exam files 30 days after the marking deadline and keeps the marks.

## Develop

- `npm test` runs all tests. The first run downloads a temporary MongoDB; your real database and files are not touched.
- `npm run dev:web` serves the pages with live reload while `npm start` runs the API.

`src/` is the NestJS API. `web/` is the React app, built into `public/`.
