require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const { PrismaClient } = require('@prisma/client');
const { PrismaSessionStore } = require('@quixo3/prisma-session-store');

const prisma = new PrismaClient();

const app = express();
const PORT = process.env.PORT || 5555;

// Set EJS as template engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Serve static files from this project directory regardless of CWD
app.use(express.static(path.join(__dirname, 'public')));

// Sessions with Prisma-backed store
const sessionSecret = process.env.SESSION_SECRET || 'dev-secret-change-me';
app.use(
  session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: !!process.env.COOKIE_SECURE,
      maxAge: 1000 * 60 * 60 * 8 // 8 hours
    },
    store: new PrismaSessionStore(prisma, {
      checkPeriod: 120000,
      dbRecordIdFunction: undefined,
      dbRecordIdIsSessionId: false
    })
  })
);

app.use(passport.initialize());
app.use(passport.session());

// Passport serialize/deserialize
passport.serializeUser((user, done) => {
  done(null, user.id);
});
passport.deserializeUser(async (id, done) => {
  try {
    const user = await prisma.user.findUnique({ where: { id } });
    done(null, user || null);
  } catch (e) {
    done(e);
  }
});

const allowedEmails = (process.env.ALLOWED_EMAILS || '')
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

// Google OAuth strategy
passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      callbackURL: process.env.GOOGLE_CALLBACK_URL || '/auth/google/callback'
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const emailRaw = (profile.emails && profile.emails[0] && profile.emails[0].value) || '';
        const email = emailRaw.toLowerCase();
        console.log('[oauth] profile email:', emailRaw);
        if (allowedEmails.length && !allowedEmails.includes(email)) {
          console.warn('[oauth] blocked email not in ALLOWED_EMAILS:', emailRaw);
          return done(null, false, { message: 'Email not allowed' });
        }

        const user = await prisma.user.upsert({
          where: { email },
          create: {
            email,
            name: profile.displayName || null,
            image: (profile.photos && profile.photos[0] && profile.photos[0].value) || null,
            accounts: {
              create: {
                provider: 'google',
                providerAccountId: profile.id,
                type: 'oauth',
                access_token: accessToken || null,
                refresh_token: refreshToken || null
              }
            }
          },
          update: {
            name: profile.displayName || null,
            image: (profile.photos && profile.photos[0] && profile.photos[0].value) || null
          }
        });

  console.log('[oauth] upserted user id:', user.id);
  return done(null, user);
      } catch (e) {
  console.error('[oauth] error:', e);
        return done(e);
      }
    }
  )
);

// Auth routes
app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));
function handleGoogleCallback(req, res, next) {
  passport.authenticate('google', (err, user, info) => {
    if (err) {
      console.error('[oauth] callback error:', err);
      return res.redirect('/login?error=oauth_error');
    }
    if (!user) {
      const msg = (info && info.message) || 'auth_failed';
      console.warn('[oauth] no user from callback:', msg);
      return res.redirect('/login?error=' + encodeURIComponent(msg));
    }
    req.logIn(user, (err2) => {
      if (err2) {
        console.error('[oauth] login error:', err2);
        return res.redirect('/login?error=login_failed');
      }
      req.session.save(() => res.redirect('/'));
    });
  })(req, res, next);
}

app.get('/auth/google/callback', handleGoogleCallback);
// Support NextAuth-style callback path if configured in env
app.get('/api/auth/callback/google', handleGoogleCallback);
app.post('/logout', (req, res, next) => {
  req.logout(err => {
    if (err) return next(err);
    req.session.destroy(() => res.redirect('/login'));
  });
});

function ensureAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated()) return next();
  if (req.path.startsWith('/auth')) return next();
  if (req.path.startsWith('/api/auth')) return next();
  if (req.path === '/login') return next();
  return res.redirect('/login');
}

app.get('/login', (req, res) => {
  const err = req.query.error ? String(req.query.error) : '';
  const errHtml = err
    ? `<div style="margin:14px 0;padding:10px 12px;border:1px solid #a33;color:#ffd7d7;background:#3b1a1a;border-radius:6px;">Login error: ${err}</div>`
    : '';
  res.send(`<!doctype html><html><head><title>Login</title>
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body style="background:#1e1e1e;color:#d4d4d4;font-family:Segoe UI,Tahoma,Arial,sans-serif;min-height:100vh;margin:0;display:flex;align-items:center;justify-content:center;">
  <div style="width:100%;max-width:520px;background:#252526;padding:28px;border:1px solid #3e3e42;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,0.35);text-align:center;">
    <h2 style="color:#569cd6;margin:0 0 8px 0;">Log Viewer Login</h2>
    ${errHtml}
    <p style="margin: 8px 0 18px;">Sign in with Google to continue.</p>
    <a href="/auth/google" style="display:inline-block;background:#0e639c;border:1px solid #1177bb;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">Continue with Google</a>
  </div></body></html>`);
});

// Quick auth status endpoint
app.get('/me', (req, res) => {
  if (req.isAuthenticated && req.isAuthenticated()) {
    return res.json({ authenticated: true, user: { id: req.user.id, email: req.user.email, name: req.user.name } });
  }
  return res.json({ authenticated: false });
});

// Apply auth for protected routes below
app.use(ensureAuth);

// Resolve the log file path with environment overrides and safe fallbacks
function resolveLogPath() {
  const envPath = process.env.LOG_FILE || process.env.LOG_FILE_PATH;
  const candidates = [];

  if (envPath) {
    // If env path is absolute, use as-is; else try relative to CWD then __dirname
    candidates.push(
      path.isAbsolute(envPath) ? envPath : path.resolve(process.cwd(), envPath)
    );
    if (!path.isAbsolute(envPath)) {
      candidates.push(path.resolve(__dirname, envPath));
    }
  }

  // Default candidates
  candidates.push('/var/log/alta.log');
  candidates.push(path.join(__dirname, "alta.log"));
  candidates.push(path.join(process.cwd(), "alta.log"));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {
      // ignore permission/IO errors here; we'll error on read instead
    }
  }
  // Return the first candidate even if it doesn't exist; read step will handle error
  return candidates[0];
}

// Function to parse log entries
function parseLogLine(line) {
  if (!line || !line.trim()) return null;

  // Try JSON first (your syslog-ng template is JSON Lines)
  if (line.trim().startsWith("{")) {
    try {
      const j = JSON.parse(line);

      // Prefer ISODATE if present; fall back to any common timestamp keys
      const tsRaw =
        j.ISODATE || j.timestamp || j.time || j.date || j["@timestamp"] || null;

      // Show the ISO string for display; keep an epoch for robust sorting
      const timestamp = tsRaw ? String(tsRaw) : "";
      const tsEpoch = tsRaw ? Date.parse(tsRaw) : NaN;

      // Source: where the log came from (router/NVR/etc.). Use HOST if present.
      // If HOST is missing, leave blank and we’ll still have the client IP column.
      const source = j.HOST ? String(j.HOST) : "";

      // Full message text lives in MESSAGE
      const message = j.MESSAGE ? String(j.MESSAGE) : line;

      // Pull a client IP from DHCP-style messages:
      // examples:
      //   "DHCPREQUEST(br-lan_112) 10.1.12.101 80:69:1a:7b:b3:34"
      //   "DHCPACK(br-lan_2) 192.168.0.164 00:30:4d:05:a2:09 iPhone4x"
      let clientIP = "";
      let deviceName = "";

      const dhcpIpMatch = message.match(
        /DHCP(?:ACK|REQUEST|DISCOVER|NAK|DECLINE|RELEASE|INFORM)\([^)]*\)\s+(\d{1,3}(?:\.\d{1,3}){3})/i
      );
      if (dhcpIpMatch) clientIP = dhcpIpMatch[1];

      // If we still don’t have a client IP, take the first IPv4 in the message that isn't the HOST
      if (!clientIP) {
        const ipRegex = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
        let m;
        while ((m = ipRegex.exec(message)) !== null) {
          if (!source || m[1] !== source) {
            clientIP = m[1];
            break;
          }
        }
      }

      // Device name heuristic for DHCP: IP [MAC] [NAME]
      // Grab a hostname-like token after MAC, if present.
      const dhcpDetailMatch = message.match(
        /DHCP(?:ACK|REQUEST|DISCOVER|NAK|DECLINE|RELEASE|INFORM)\([^)]*\)\s+\d{1,3}(?:\.\d{1,3}){3}\s+([0-9a-f:]{11,})\s+([^\s)]+)?/i
      );
      if (dhcpDetailMatch) {
        const maybeName = dhcpDetailMatch[2];
        if (
          maybeName &&
          !maybeName.match(/\d{1,3}(?:\.\d{1,3}){3}/) && // not an IP
          !maybeName.includes(":") && // not a MAC or key:value
          !maybeName.includes("(") &&
          !maybeName.includes(")")
        ) {
          deviceName = maybeName;
        }
      }

      // If nothing obvious, try a lightweight name token near the end
      if (!deviceName) {
        const tail = message.trim().split(/\s+/);
        const last = tail[tail.length - 1] || "";
        if (
          last &&
          !last.match(/\d{1,3}(?:\.\d{1,3}){3}/) &&
          !last.includes(":") &&
          last.length > 2
        ) {
          deviceName = last.replace(/[",]$/g, "");
        }
      }

      // Log type from either PROGRAM or MESSAGE
      const program = (j.PROGRAM || "").toLowerCase();
      let logType = "other";
      if (program.includes("dhcp") || /DHCP/i.test(message)) logType = "dhcp";
      else if (
        /STA|AP-STA|IEEE 802\.11|WPA|EAPOL|associated|authenticated/i.test(
          message
        )
      )
        logType = "wifi";
      else if (/scan|scanning/i.test(message)) logType = "scan";

      return {
        timestamp, // display as ISO string so your client-side sort still works
        tsEpoch: isNaN(tsEpoch) ? 0 : tsEpoch, // for server-side sorting
        source,
        message,
        logType,
        clientIP: clientIP || "",
        deviceName: deviceName || "",
      };
    } catch (e) {
      // fall through to plain-text parser
    }
  }

  // -------- Plain-text fallback (your original logic, tidied slightly) --------
  const parts = line.split(/\s+/);
  if (parts.length < 3) return null;

  const timestamp = parts[0];
  const tsEpoch = Date.parse(timestamp) || 0;
  const source = parts[1];
  const message = parts.slice(2).join(" ");

  const ipRegex = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
  let clientIP = "";
  let m;
  while ((m = ipRegex.exec(message)) !== null) {
    if (m[1] !== source && !m[1].startsWith("255.") && !m[1].startsWith("0.")) {
      clientIP = m[1];
      break;
    }
  }

  let deviceName = "";
  if (/DHCP/i.test(message)) {
    const tokens = message.split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (
      last &&
      !last.includes(":") &&
      !last.includes(".") &&
      !/[()]/.test(last) &&
      last.length > 2
    ) {
      deviceName = last;
    }
  }

  let logType = "other";
  if (/DHCP/i.test(message)) logType = "dhcp";
  else if (
    /STA|AP-STA|IEEE 802\.11|WPA|EAPOL|associated|authenticated/i.test(message)
  )
    logType = "wifi";
  else if (/scan|scanning/i.test(message)) logType = "scan";

  return { timestamp, tsEpoch, source, message, logType, clientIP, deviceName };
}

// Function to read and parse the log file
function readLogFile(logPathOverride) {
  try {
    const logPath = logPathOverride || resolveLogPath();
    const data = fs.readFileSync(logPath, "utf8");
    const lines = data.split("\n");

    const logs = lines.map(parseLogLine).filter((log) => log !== null);

    return logs;
  } catch (error) {
    const hint =
      "Set LOG_FILE or LOG_FILE_PATH env var to the absolute path of your alta.log (e.g., export LOG_FILE=/path/to/alta.log)";
    console.error("Error reading log file:", error, "\nHint:", hint);
    return [];
  }
}

function getLogPath(req) {
  const q =
    req && req.query && req.query.logFile ? String(req.query.logFile) : "";
  if (q) {
    // Prefer absolute; if relative, resolve to CWD first, then __dirname
    return path.isAbsolute(q) ? q : path.resolve(process.cwd(), q);
  }
  return resolveLogPath();
}

// Convert dotted-quad IPv4 to a sortable integer; invalid/empty -> -1
function ipToNum(ip) {
  if (!ip || typeof ip !== "string") return -1;
  const parts = ip.split(".").map((n) => parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => isNaN(n) || n < 0 || n > 255))
    return -1;
  return (
    ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
  );
}

// Routes
app.get("/", (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const perPage = parseInt(req.query.perPage) || 50;
  const search = req.query.search || "";
  const sortBy = req.query.sortBy || "timestamp";
  const sortOrder = req.query.sortOrder || "desc";
  const typeFilter = req.query.type || "";
  let live = true;
  if (Object.prototype.hasOwnProperty.call(req.query, "live")) {
    live = req.query.live === "1" || req.query.live === "true";
  }
  const lines = parseInt(req.query.lines) || 200;
  const currentLogPath = getLogPath(req);

  let logs = readLogFile(currentLogPath);

  // Filter by type if specified
  if (typeFilter) {
    logs = logs.filter((log) => log.logType === typeFilter);
  }

  // Filter logs if search query provided
  if (search) {
    logs = logs.filter(
      (log) =>
        log.message.toLowerCase().includes(search.toLowerCase()) ||
        log.source.toLowerCase().includes(search.toLowerCase()) ||
        log.logType.toLowerCase().includes(search.toLowerCase()) ||
        log.clientIP.toLowerCase().includes(search.toLowerCase()) ||
        log.deviceName.toLowerCase().includes(search.toLowerCase())
    );
  }

  // Sort logs
  logs.sort((a, b) => {
    let comparison = 0;

    switch (sortBy) {
      case "timestamp":
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
        break;
      case "source":
        comparison = a.source.localeCompare(b.source);
        break;
      case "clientIP":
        comparison = ipToNum(a.clientIP) - ipToNum(b.clientIP);
        break;
      case "deviceName":
        comparison = a.deviceName.localeCompare(b.deviceName);
        break;
      case "message":
        comparison = a.message.localeCompare(b.message);
        break;
      case "logType":
        comparison = a.logType.localeCompare(b.logType);
        break;
      default:
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
    }

    return sortOrder === "desc" ? -comparison : comparison;
  });

  // If live tail mode, only show the last N lines and no pagination UI
  if (live) {
    const totalLogs = logs.length;
    // logs are already sorted by timestamp desc; take the first N
    const lastLogs = logs.slice(0, Math.max(0, lines));
    return res.render("index", {
      logs: lastLogs,
      currentPage: 1,
      totalPages: 1,
      totalLogs,
      perPage: lines,
      search,
      sortBy,
      sortOrder,
      typeFilter,
      hasNextPage: false,
      hasPrevPage: false,
      liveMode: true,
      lines,
      currentLogPath,
  sseUrl: `/stream?lines=${encodeURIComponent(
        lines
  )}&logFile=${encodeURIComponent(currentLogPath)}`,
  user: req.user || null
    });
  }

  // Pagination (non-live)
  const totalLogs = logs.length;
  const totalPages = Math.ceil(totalLogs / perPage);
  const startIndex = (page - 1) * perPage;
  const endIndex = startIndex + perPage;
  const paginatedLogs = logs.slice(startIndex, endIndex);

  res.render("index", {
    logs: paginatedLogs,
    currentPage: page,
    totalPages,
    totalLogs,
    perPage,
    search,
    sortBy,
    sortOrder,
    typeFilter,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
    liveMode: false,
    lines,
    currentLogPath,
  sseUrl: `/stream?lines=${encodeURIComponent(
      lines
  )}&logFile=${encodeURIComponent(currentLogPath)}`,
  user: req.user || null
  });
});

// API endpoint for JSON data
app.get("/api/logs", (req, res) => {
  const search = req.query.search || "";
  const typeFilter = req.query.type || "";
  const sortBy = req.query.sortBy || "timestamp";
  const sortOrder = req.query.sortOrder || "desc";
  const currentLogPath = getLogPath(req);

  let logs = readLogFile(currentLogPath);

  // Filter by type if specified
  if (typeFilter) {
    logs = logs.filter((log) => log.logType === typeFilter);
  }

  // Filter logs if search query provided
  if (search) {
    logs = logs.filter(
      (log) =>
        log.message.toLowerCase().includes(search.toLowerCase()) ||
        log.source.toLowerCase().includes(search.toLowerCase()) ||
        log.logType.toLowerCase().includes(search.toLowerCase()) ||
        log.clientIP.toLowerCase().includes(search.toLowerCase()) ||
        log.deviceName.toLowerCase().includes(search.toLowerCase())
    );
  }

  // Sort logs
  logs.sort((a, b) => {
    let comparison = 0;

    switch (sortBy) {
      case "timestamp":
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
        break;
      case "source":
        comparison = a.source.localeCompare(b.source);
        break;
      case "clientIP":
        comparison = ipToNum(a.clientIP) - ipToNum(b.clientIP);
        break;
      case "deviceName":
        comparison = a.deviceName.localeCompare(b.deviceName);
        break;
      case "message":
        comparison = a.message.localeCompare(b.message);
        break;
      case "logType":
        comparison = a.logType.localeCompare(b.logType);
        break;
      default:
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
    }

    return sortOrder === "desc" ? -comparison : comparison;
  });

  res.json({
    logs: logs,
    total: logs.length,
  });
});

// SSE endpoint for live tailing of a log file
app.get("/stream", (req, res) => {
  const logPath = getLogPath(req);
  const lines = parseInt(req.query.lines) || 200;

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  let watcher;
  let lastSize = 0;
  let remainder = "";

  function send(event, payload) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }

  function sendInit() {
    try {
      const data = fs.readFileSync(logPath, "utf8");
      const stats = fs.statSync(logPath);
      lastSize = stats.size;
      const allLines = data.split("\n");
      const logs = allLines.map(parseLogLine).filter(Boolean);
      const last = logs.slice(Math.max(0, logs.length - lines));
      send("init", { logs: last });
    } catch (e) {
      send("error", {
        message: `Cannot read log file: ${logPath}`,
        error: String(e),
      });
    }
  }

  function onChange() {
    fs.stat(logPath, (err, stats) => {
      if (err || !stats) return;
      if (stats.size < lastSize) {
        // Truncated or rotated
        lastSize = 0;
        remainder = "";
      }
      if (stats.size > lastSize) {
        const stream = fs.createReadStream(logPath, {
          encoding: "utf8",
          start: lastSize,
          end: stats.size - 1,
        });
        let chunk = "";
        stream.on("data", (d) => {
          chunk += d;
        });
        stream.on("end", () => {
          lastSize = stats.size;
          const text = remainder + chunk;
          const parts = text.split("\n");
          remainder = parts.pop() || "";
          for (const line of parts) {
            const parsed = parseLogLine(line);
            if (parsed) send("log", parsed);
          }
        });
      }
    });
  }

  // Initial snapshot
  sendInit();

  // Start watching for changes
  try {
    watcher = fs.watch(logPath, { persistent: true }, (eventType) => {
      if (eventType === "change") onChange();
    });
  } catch (e) {
    send("error", {
      message: `Cannot watch log file: ${logPath}`,
      error: String(e),
    });
  }

  // Heartbeat to keep the connection alive
  const hb = setInterval(() => res.write(":heartbeat\n\n"), 30000);

  req.on("close", () => {
    clearInterval(hb);
    if (watcher)
      try {
        watcher.close();
      } catch (_) {}
  });
});

app.listen(PORT, () => {
  console.log(`Log viewer running on http://localhost:${PORT}`);
});
