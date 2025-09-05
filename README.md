# Log Viewer

A simple Express.js web application for viewing system logs.

## Features

- View syslog entries in a web browser
- Search through log entries
- Pagination support
- Dark theme optimized for reading logs
- Responsive design
- No JavaScript required (server-side rendering)

## Installation

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start the server:
   ```bash
   npm start
   ```

   Or for development with auto-restart:
   ```bash
   npm run dev
   ```

3. Open your browser to `http://localhost:3000`

## Usage

- The main page displays the most recent log entries first
- Use the search box to filter logs by content
- Navigate through pages using the pagination controls
- Adjust the number of entries per page using the dropdown

## API

The application also provides a JSON API endpoint:

- `GET /api/logs` - Returns all logs in JSON format
- `GET /api/logs?search=term` - Returns filtered logs

## Log Format

The application expects log files in the following format:
```
TIMESTAMP SOURCE MESSAGE
```

Example:
```
2025-07-31T17:54:17.000+00:00 216.188.236.75 DHCPREQUEST(br-lan_2) 192.168.0.62 cc:96:e5:49:fd:7b
```
