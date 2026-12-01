# Local development and verification

Omulimi can be developed and tested without relying on a Vercel preview deployment.

## 1. Get the feature branch

```bash
git switch feature/farmer-identity-stages
git pull origin feature/farmer-identity-stages
```

## 2. Install dependencies

```bash
npm ci
```

## 3. Configure local environment

Create a local `.env` file in the project root and add the environment variables required by the features you want to test. Use the project's existing server-side integration settings for Supabase, Gemini, PlantNet, iSDAsoil and Copernicus where applicable.

Never commit `.env`, service-role keys, API secrets or private credentials. Keep server-only credentials on the server; do not add them to variables exposed to the browser.

Some external integrations require an internet connection even when the app itself is running locally.

## 4. Start Omulimi locally

```bash
npm run dev
```

Open **http://localhost:3000** in the browser on the same device, or use your development environment's forwarded port if the server is running remotely.

The Express development server runs Vite and mounts the same API handler modules used by Vercel. This means local requests exercise the shared API validation, authentication and response code rather than a separate simplified copy. The Watchdog routes are available at:

- `/api/watchdog/ingest`
- `/api/watchdog/publish`
- `/api/watchdog/review`

The local server accepts JSON request bodies up to 6 MB to support the soil-photo endpoint.

## 5. Run the verification checks

In a separate terminal:

```bash
npm run lint
npm run test:disease
npm run build
```

Before calling a change complete, also test the actual affected screen and its full user journey in the browser. Automated checks do not replace testing with a signed-in test account and the required backend credentials.

## 6. Commit and verify on GitHub

```bash
git status
git add .
git commit -m "Describe the completed change"
git push origin feature/farmer-identity-stages
```

Confirm the pushed commit is visible on the feature branch and that the GitHub Actions checks for that exact commit pass. Keep changes off `main` until the pull request is reviewed and explicitly approved.

## What each check proves

- `npm run lint`: TypeScript type-checking completes.
- `npm run test:disease`: the disease validation tests pass.
- `npm run build`: the frontend and Node server bundle successfully.
- Browser testing: the changed screens and journeys behave as expected with the required environment and backend services.

A successful build alone does not prove that live database operations, third-party APIs, permissions or farmer journeys work. Those require separate integration and end-to-end tests.
