# StreamSphere web

Next.js App Router client for the StreamSphere platform. It communicates with the Express REST API through `NEXT_PUBLIC_API_BASE_URL`. API credentials, session records and playback signing secrets stay on the API service.

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. See the root README for demo users, API setup and known limitations.
