const crypto = require("crypto");
const Auth = require("../model/auth");
const User = require("../model/user");
const QrSession = require("../model/qrSession");
const QrToken = require("../model/qrToken");
const { issueSessionToken, sendLoginResponse } = require("../utils/session");

const SESSION_TTL_MS = 2 * 60 * 1000; // QR shown on the login page
const DEFAULT_TOKEN_MINUTES = 24 * 60;
const MAX_TOKEN_MINUTES = 7 * 24 * 60;

const sha256 = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex");
const randomHex = (bytes) => crypto.randomBytes(bytes).toString("hex");
const isHex = (v, len) => typeof v === "string" && new RegExp(`^[0-9a-f]{${len}}$`).test(v);
const safeEqual = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------------------------------------------------------------------------
// Flow A - approve on a logged-in phone
// ---------------------------------------------------------------------------

// POST /auth/v1/QrSession  (public)
// Called by the login page. Returns the QR content and a private polling secret.
const createQrSession = async (req, res) => {
  try {
    const code = randomHex(16);
    const secret = randomHex(32);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await QrSession.create({
      code,
      secretHash: sha256(secret),
      requestIp: req.ip,
      requestUserAgent: String(req.headers["user-agent"] || "").slice(0, 200),
      expiresAt,
    });

    res.status(201).json({
      code,
      secret, // keep in memory on the login page, never put it in the QR
      qrPayload: `jasmen-qr:session:${code}`,
      expiresAt,
    });
  } catch (error) {
    res.status(500).json({ msg: "Could not create QR session" });
  }
};

// GET /auth/v1/QrSession/:code  (logged-in phone)
// Lets the phone show "Sign in a device from <ip / browser>?" before approving,
// which defends against someone tricking a user into approving a QR.
const getQrSessionInfo = async (req, res) => {
  try {
    if (!isHex(req.params.code, 32)) {
      return res.status(404).json({ msg: "QR code not valid or expired" });
    }
    const session = await QrSession.findOne({
      code: req.params.code,
      status: "pending",
      expiresAt: { $gt: new Date() },
    }).lean();
    if (!session) {
      return res.status(404).json({ msg: "QR code not valid or expired" });
    }
    res.json({
      code: session.code,
      requestIp: session.requestIp,
      requestUserAgent: session.requestUserAgent,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    });
  } catch (error) {
    res.status(500).json({ msg: "Server error" });
  }
};

// POST /auth/v1/QrSession/Approve  { code }  (logged-in phone)
const approveQrSession = async (req, res) => {
  try {
    const { code } = req.body || {};
    if (!isHex(code, 32)) {
      return res.status(404).json({ msg: "QR code not valid or expired" });
    }
    const session = await QrSession.findOneAndUpdate(
      { code, status: "pending", expiresAt: { $gt: new Date() } },
      { status: "approved", authId: req.user._id, approvedAt: new Date() },
      { new: true }
    );
    if (!session) {
      return res.status(404).json({ msg: "QR code not valid or expired" });
    }
    res.json({ msg: "Device approved" });
  } catch (error) {
    res.status(500).json({ msg: "Server error" });
  }
};

// POST /auth/v1/QrSession/Status  { code, secret }  (public, polled by login page)
// -> 200 { status: "pending" } | 200 login response | 410 { status: "expired" }
const getQrSessionStatus = async (req, res) => {
  try {
    const { code, secret } = req.body || {};
    if (!isHex(code, 32) || !isHex(secret, 64)) {
      return res.status(410).json({ status: "expired" });
    }

    const session = await QrSession.findOne({ code });
    if (
      !session ||
      !safeEqual(session.secretHash, sha256(secret)) ||
      session.expiresAt <= new Date() ||
      session.status === "consumed"
    ) {
      return res.status(410).json({ status: "expired" });
    }

    if (session.status === "pending") {
      return res.json({ status: "pending" });
    }

    // approved: hand out the session exactly once
    const consumed = await QrSession.findOneAndUpdate(
      { _id: session._id, status: "approved" },
      { status: "consumed" }
    );
    if (!consumed) return res.status(410).json({ status: "expired" });

    const authDoc = await Auth.findById(session.authId);
    if (!authDoc) return res.status(410).json({ status: "expired" });

    const token = await issueSessionToken(authDoc);
    return sendLoginResponse(res, authDoc, token);
  } catch (error) {
    res.status(500).json({ msg: "Server error" });
  }
};

// ---------------------------------------------------------------------------
// Flow B - admin-issued QR for a resident (or admin)
// ---------------------------------------------------------------------------

// Accepts either the Auth id or the User id of the person.
const resolveAuthAccount = async (id) => {
  let authDoc = await Auth.findById(id);
  if (authDoc) return authDoc;
  const userDoc = await User.findById(id).select("email").lean();
  if (!userDoc) return null;
  return Auth.findOne({ email: String(userDoc.email).toLowerCase() });
};

// POST /auth/v1/QrToken/Issue  { userId, expiresInMinutes?, singleUse?, label? }  (admin)
const issueQrToken = async (req, res) => {
  try {
    const { userId, label } = req.body || {};
    if (typeof userId !== "string" || !/^[0-9a-fA-F]{24}$/.test(userId)) {
      return res.status(400).json({ msg: "Valid userId is required" });
    }

    let minutes = req.body.expiresInMinutes;
    if (minutes === undefined) minutes = DEFAULT_TOKEN_MINUTES;
    if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 1 || minutes > MAX_TOKEN_MINUTES) {
      return res.status(400).json({
        msg: `expiresInMinutes must be a number between 1 and ${MAX_TOKEN_MINUTES}`,
      });
    }
    const singleUse = req.body.singleUse === undefined ? true : req.body.singleUse;
    if (typeof singleUse !== "boolean") {
      return res.status(400).json({ msg: "singleUse must be a boolean" });
    }

    const authDoc = await resolveAuthAccount(userId);
    if (!authDoc) return res.status(404).json({ msg: "Account not found" });

    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + minutes * 60 * 1000);

    const doc = await QrToken.create({
      tokenHash: sha256(token),
      authId: authDoc._id,
      createdBy: req.user._id,
      label: typeof label === "string" ? label.slice(0, 100) : "",
      singleUse,
      expiresAt,
    });

    // The raw token is returned ONLY here; put `qrPayload` into the QR image.
    res.status(201).json({
      id: doc._id,
      userName: authDoc.userName,
      token,
      qrPayload: `jasmen-qr:token:${token}`,
      singleUse,
      expiresAt,
    });
  } catch (error) {
    res.status(500).json({ msg: "Could not issue QR token" });
  }
};

// POST /auth/v1/QrToken/Login  { token }  (public)
const loginWithQrToken = async (req, res) => {
  try {
    let { token } = req.body || {};
    if (typeof token === "string" && token.startsWith("jasmen-qr:token:")) {
      token = token.slice("jasmen-qr:token:".length);
    }
    if (typeof token !== "string" || token.length < 20 || token.length > 100) {
      return res.status(401).json({ msg: "QR code not valid or expired" });
    }

    const filter = {
      tokenHash: sha256(token),
      revoked: false,
      expiresAt: { $gt: new Date() },
    };

    const found = await QrToken.findOne(filter);
    if (!found) return res.status(401).json({ msg: "QR code not valid or expired" });

    // Single-use tokens are claimed atomically so two scans cannot both win
    const claimed = await QrToken.findOneAndUpdate(
      found.singleUse ? { _id: found._id, usedAt: null, revoked: false } : { _id: found._id, revoked: false },
      found.singleUse ? { usedAt: new Date(), lastUsedAt: new Date() } : { lastUsedAt: new Date() }
    );
    if (!claimed) return res.status(401).json({ msg: "QR code not valid or expired" });

    const authDoc = await Auth.findById(found.authId);
    if (!authDoc) return res.status(401).json({ msg: "QR code not valid or expired" });

    const sessionToken = await issueSessionToken(authDoc);
    return sendLoginResponse(res, authDoc, sessionToken);
  } catch (error) {
    res.status(500).json({ msg: "Server error" });
  }
};

// GET /auth/v1/QrToken?userId=  (admin) - never exposes hashes or raw tokens
const listQrTokens = async (req, res) => {
  try {
    const filter = {};
    if (req.query.userId) {
      const authDoc = await resolveAuthAccount(String(req.query.userId));
      if (!authDoc) return res.json([]);
      filter.authId = authDoc._id;
    }
    const tokens = await QrToken.find(filter)
      .select("-tokenHash -__v")
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.json(tokens);
  } catch (error) {
    res.status(500).json({ msg: "Server error" });
  }
};

// DELETE /auth/v1/QrToken/:id  (admin)
const revokeQrToken = async (req, res) => {
  try {
    const doc = await QrToken.findByIdAndUpdate(
      req.params.id,
      { revoked: true },
      { new: true }
    );
    if (!doc) return res.status(404).json({ msg: "QR token not found" });
    res.json({ msg: "QR token revoked" });
  } catch (error) {
    res.status(400).json({ msg: "Invalid id" });
  }
};

module.exports = {
  createQrSession,
  getQrSessionInfo,
  approveQrSession,
  getQrSessionStatus,
  issueQrToken,
  loginWithQrToken,
  listQrTokens,
  revokeQrToken,
};
