// ── Lớp bảo mật cho app cá nhân ─────────────────────────────────────────────
// Mục tiêu: chặn người lạ nhưng không làm phiền chủ máy.
//   • Một mã truy cập duy nhất (APP_TOKEN trong .env), nhập một lần trên mỗi thiết bị.
//   • Ảnh hiển thị bằng <img> không gửi được header, nên dùng "media key" chỉ-đọc
//     (dẫn xuất từ APP_TOKEN) gắn vào URL ảnh.
//   • CORS chỉ cho phép các origin của app; yêu cầu thay đổi dữ liệu từ origin lạ bị chặn.
const crypto = require('crypto');
const fs = require('fs');

const MIN_TOKEN_LENGTH = 12;
// Chặn đoán mã: một nguồn thử quá MAX_GUESSES mã SAI KHÁC NHAU trong cửa sổ thời gian thì bị khóa.
// Gửi lặp lại cùng một mã cũ (ví dụ thiết bị còn lưu mã trước khi đổi) chỉ tính một lần.
const MAX_GUESSES = 10;
const GUESS_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const DEFAULT_ORIGINS = [
  // Capacitor APK (androidScheme http/https) và Vite dev server trên chính PC.
  'http://localhost', 'https://localhost', 'capacitor://localhost',
  'http://localhost:5173', 'http://127.0.0.1:5173',
  'http://localhost:5174', 'http://127.0.0.1:5174',
  'http://localhost:3000', 'http://127.0.0.1:3000'
];
// Chỉ các route trả về ảnh mới chấp nhận media key (chỉ đọc, chỉ GET).
const MEDIA_ROUTE = /^\/api\/(?:gallery\/[^/]+|trash\/\d{13}_[a-f0-9-]{36}\/thumbnail|chats\/[^/]+\/media\/[^/]+|output\/[^/]+|batch\/thumb\/[a-f0-9-]{36})$/;

function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// Đọc APP_TOKEN; nếu chưa có thì tạo mới và ghi thêm vào .env để lần sau dùng lại.
function loadOrCreateToken(envFile, log = console) {
  const existing = String(process.env.APP_TOKEN || '').trim();
  if (existing.length >= MIN_TOKEN_LENGTH) return existing;
  if (existing) {
    // Không tự thay mã người dùng đã đặt: báo lỗi rõ ràng để sửa trong .env.
    throw new Error(`APP_TOKEN trong .env quá ngắn (${existing.length} ký tự). Cần ít nhất ${MIN_TOKEN_LENGTH} ký tự.`);
  }
  const token = generateToken();
  try {
    const current = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
    const separator = current && !current.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(envFile, `${separator}\n# Mã truy cập app (nhập một lần trên mỗi thiết bị)\nAPP_TOKEN=${token}\n`);
    log.warn(`[SECURITY] Đã tạo APP_TOKEN mới và lưu vào ${envFile}`);
  } catch (error) {
    log.warn(`[SECURITY] Không ghi được APP_TOKEN vào .env (${error.message}). Mã chỉ dùng cho phiên chạy này.`);
  }
  process.env.APP_TOKEN = token;
  return token;
}

function deriveMediaKey(token) {
  return crypto.createHmac('sha256', token).update('media-v1').digest('base64url');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function parseOrigins(value) {
  return String(value || '').split(',').map(item => item.trim().replace(/\/+$/, '')).filter(Boolean);
}

function isLoopbackHost(host) {
  const value = String(host || '').trim().toLowerCase();
  return value === '127.0.0.1' || value === 'localhost' || value === '::1' || value === '[::1]';
}

function installSecurity(app, { token, extraOrigins = [], log = console } = {}) {
  if (!token || token.length < MIN_TOKEN_LENGTH) throw new Error('APP_TOKEN thiếu hoặc quá ngắn');
  const mediaKey = deriveMediaKey(token);
  const allowedOrigins = new Set([...DEFAULT_ORIGINS, ...extraOrigins].map(origin => origin.toLowerCase()));

  const originAllowed = (origin, req) => {
    if (!origin) return true; // Yêu cầu cùng origin hoặc không phải từ trình duyệt.
    const normalized = origin.toLowerCase();
    if (allowedOrigins.has(normalized)) return true;
    // Cùng origin với chính trang đang được phục vụ (web build do Express phục vụ).
    const host = req.get('x-forwarded-host') || req.get('host');
    return Boolean(host) && (normalized === `https://${host}`.toLowerCase() || normalized === `http://${host}`.toLowerCase());
  };

  app.disable('x-powered-by');

  // Nguồn yêu cầu: Tailscale Serve/Vite gửi kèm X-Forwarded-For; truy cập trực tiếp dùng địa chỉ socket.
  const clientKey = req => String(req.get('x-forwarded-for') || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  const guesses = new Map(); // clientKey -> { wrong: Map<hash, time>, lockedUntil }
  const hashGuess = value => crypto.createHash('sha256').update(String(value)).digest('base64url').slice(0, 16);
  function lockedFor(req) {
    const entry = guesses.get(clientKey(req));
    return entry && entry.lockedUntil > Date.now() ? entry.lockedUntil - Date.now() : 0;
  }
  function recordWrong(req, value) {
    const key = clientKey(req);
    const now = Date.now();
    const entry = guesses.get(key) || { wrong: new Map(), lockedUntil: 0 };
    for (const [hash, time] of entry.wrong) if (now - time > GUESS_WINDOW_MS) entry.wrong.delete(hash);
    entry.wrong.set(hashGuess(value), now);
    if (entry.wrong.size >= MAX_GUESSES) {
      entry.lockedUntil = now + LOCK_MS;
      entry.wrong.clear();
      log.warn(`[SECURITY] Khóa ${Math.round(LOCK_MS / 60000)} phút vì thử quá nhiều mã sai từ ${key}`);
    }
    guesses.set(key, entry);
    if (guesses.size > 1000) guesses.delete(guesses.keys().next().value);
  }
  const lockedResponse = (res, ms) => res.status(429).json({ error: `Nhập sai mã quá nhiều lần. Thử lại sau ${Math.ceil(ms / 60000)} phút.`, code: 'AUTH_LOCKED' });

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');

    const origin = req.get('origin');
    const allowed = originAllowed(origin, req);
    if (origin && allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Source');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', [
        'Content-Disposition', 'X-Prompt-ID', 'X-Filename', 'X-Seed', 'X-Denoise', 'X-Steps', 'X-Cfg',
        'X-Images-Found', 'X-All-Filenames', 'X-Face-Reference', 'X-Mask-Filename', 'X-Output-Source'
      ].join(', '));
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.status(allowed ? 204 : 403).end();
    // Chặn CSRF: mọi yêu cầu thay đổi dữ liệu từ origin lạ đều bị từ chối.
    if (!allowed && !['GET', 'HEAD'].includes(req.method)) {
      return res.status(403).json({ error: 'Origin không được phép.' });
    }
    next();
  });

  // Kiểm tra mã truy cập cho toàn bộ /api (trừ /api/auth/status để app biết có cần mã hay không).
  app.use('/api', (req, res, next) => {
    if (req.path === '/auth/status') return next();
    const locked = lockedFor(req);
    if (locked) return lockedResponse(res, locked);
    const header = req.get('authorization') || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (bearer && safeEqual(bearer, token)) return next();
    const mediaRequest = (req.method === 'GET' || req.method === 'HEAD') && MEDIA_ROUTE.test(req.originalUrl.split('?')[0]);
    if (mediaRequest && typeof req.query.k === 'string' && safeEqual(req.query.k, mediaKey)) {
      return next();
    }
    if (bearer) {
      log.warn(`[SECURITY] Sai mã truy cập: ${req.method} ${req.originalUrl.split('?')[0]}`);
      recordWrong(req, bearer);
    } else if (mediaRequest && typeof req.query.k === 'string' && req.query.k) {
      recordWrong(req, `k:${req.query.k}`);
    }
    return res.status(401).json({ error: 'Cần mã truy cập. Mở "Kết nối máy AI" để nhập mã.', code: 'AUTH_REQUIRED' });
  });

  app.get('/api/auth/status', (req, res) => {
    const locked = lockedFor(req);
    if (locked) return lockedResponse(res, locked);
    const header = req.get('authorization') || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (bearer && safeEqual(bearer, token)) return res.json({ authenticated: true, mediaKey });
    if (bearer) recordWrong(req, bearer);
    return res.status(401).json({ authenticated: false, code: 'AUTH_REQUIRED' });
  });

  return { mediaKey };
}

module.exports = { installSecurity, loadOrCreateToken, deriveMediaKey, generateToken, parseOrigins, isLoopbackHost, MIN_TOKEN_LENGTH };
