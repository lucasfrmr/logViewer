# Log Viewer

An Express.js + EJS web app to view and live-tail logs with Google OAuth sign-in and a Prisma-backed SQLite session store.

## Features

- View syslog entries in a web browser
- Search through log entries
- Pagination support
- Dark theme optimized for reading logs
- Responsive design
- Live tail via SSE (newest at top)
- Google OAuth (allow-list by email)
- SQLite via Prisma for sessions and users
- Dark, responsive UI

## Setup

1. Create an environment file from the template:
   - Copy `.env.example` to `.env` (or `.env.local`) and fill in the values:
     - PORT: Port to run (e.g., 3011)
     - SESSION_SECRET: Long random string
     - DATABASE_URL: For SQLite, use `file:./dev.db`
     - GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET: From Google Cloud Console
     - GOOGLE_CALLBACK_URL: e.g. `http://localhost:3011/api/auth/callback/google` (add this URL in Google Console too)
     - ALLOWED_EMAILS: Comma-separated list of emails allowed to sign in
     - LOG_FILE: Optional; default attempts `/var/log/alta.log`

2. Install dependencies:
   ```bash
   npm install
   ```

3. Initialize/update the database schema (generates dev.db if needed):
   ```bash
   npm run -s prisma:push
   ```

4. Start the server:
   ```bash
   npm start
   ```

   Or for development with auto-restart:
   ```bash
   npm run dev
   ```

5. Open your browser to `http://localhost:<PORT>` (default 5555 or your chosen PORT)

## Usage

- The main page displays the most recent log entries first
- Use the search box to filter logs by content
- Navigate through pages using the pagination controls (Static mode)
- Adjust the number of entries per page using the dropdown (Static mode)
- For live tailing, use the top controls or add query params described below

### Authentication
- You’ll be redirected to `/login` and prompted to sign in with Google.
- Only emails listed in `ALLOWED_EMAILS` are permitted.
- After login, a top-right bar shows your name/email and a Logout button.

### Live tail and parameters
- Default mode is live tail, newest entries first.
- You can control behavior via query params:
   - `logFile`: Absolute or relative path to the log file.
   - `live`: `1` (live) or `0` (static/paginated).
   - `lines`: Number of lines to show/tail (default 200).

Examples:
```
http://localhost:3011/?logFile=/var/log/alta.log&live=1&lines=300
http://localhost:3011/?live=0&perPage=100
```

## API

The application also provides a JSON API endpoint:

- `GET /api/logs` - Returns logs in JSON format
- `GET /api/logs?search=term` - Returns filtered logs

Auth endpoints (handled by Passport):
- `GET /auth/google` – Start OAuth login
- `GET /api/auth/callback/google` – OAuth callback (adjust if you set a different callback path)
- `POST /logout` – End session

## Log Format

The application expects log files in the following format:
```
TIMESTAMP SOURCE MESSAGE
```

Example:
```
2025-07-31T17:54:17.000+00:00 216.188.236.75 DHCPREQUEST(br-lan_2) 192.168.0.62 cc:96:e5:49:fd:7b
```

The app also understands JSON Lines (e.g., syslog-ng templated JSON) with keys like `ISODATE`, `HOST`, and `MESSAGE`.

## Troubleshooting
- If login bounces back, check that your email is in `ALLOWED_EMAILS` and the Google callback URL matches your `.env` and Google Console settings.
- Use `/me` to verify authentication status.
- If Prisma complains about schema, run:
   ```bash
   npm run -s prisma:push
   ```
   and re-run `npm start`.
