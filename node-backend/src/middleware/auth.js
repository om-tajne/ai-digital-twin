const jwt = require('jsonwebtoken');
const { auth: oauth2JwtBearer } = require('express-oauth2-jwt-bearer');

const JWT_SECRET =
  process.env.JWT_SECRET ||
  process.env.GUARDIAN_JWT_SECRET ||
  'change_this_to_a_long_random_string';
const GUARDIAN_JWT_SECRET =
  process.env.GUARDIAN_JWT_SECRET ||
  process.env.JWT_SECRET ||
  'change_this_to_a_long_random_string';
const JWT_EXPIRY = process.env.JWT_EXPIRY || '24h';

// Optional Auth0/Clerk JWKS verifier when AUTH0_ISSUER_BASE_URL + AUTH0_AUDIENCE are set
const oauth2Middleware =
  process.env.AUTH0_ISSUER_BASE_URL && process.env.AUTH0_AUDIENCE
    ? oauth2JwtBearer({
        audience: process.env.AUTH0_AUDIENCE,
        issuerBaseURL: process.env.AUTH0_ISSUER_BASE_URL,
      })
    : null;

function createStudentToken(student) {
  return jwt.sign(
    {
      sub: String(student.student_id),
      student_id: String(student.student_id),
      email: student.email,
      scope: 'student',
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRY }
  );
}

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function requireAuth(allowedScopes = ['student']) {
  return (req, res, next) => {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ success: false, error: 'Missing bearer token' });
    }

    const secrets = [];
    if (allowedScopes.includes('student')) secrets.push(JWT_SECRET);
    if (allowedScopes.includes('guardian') && !secrets.includes(GUARDIAN_JWT_SECRET)) {
      secrets.push(GUARDIAN_JWT_SECRET);
    }

    let decoded = null;
    let lastErr = null;
    for (const secret of secrets) {
      try {
        decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (decoded) {
      const scope = decoded.scope || 'student';
      if (!allowedScopes.includes(scope)) {
        return res.status(403).json({ success: false, error: 'Insufficient token scope' });
      }
      req.user = decoded;
      req.authToken = token;
      return next();
    }

    // Fallback to Auth0/Clerk OAuth2 JWKS bearer verification if configured
    if (oauth2Middleware) {
      return oauth2Middleware(req, res, (err) => {
        if (err) {
          return res.status(401).json({ success: false, error: 'Invalid or expired token' });
        }
        req.user = req.auth?.payload || {};
        req.authToken = token;
        return next();
      });
    }

    const message =
      lastErr?.name === 'TokenExpiredError' ? 'Session expired' : 'Invalid or expired token';
    return res.status(401).json({ success: false, error: message });
  };
}

module.exports = {
  createStudentToken,
  requireAuth,
  JWT_SECRET,
};
