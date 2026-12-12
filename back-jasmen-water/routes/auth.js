const express = require("express");
const { login, register, logOut, verfiyUser } = require("../controller/auth");
const {
  createQrSession,
  getQrSessionInfo,
  approveQrSession,
  getQrSessionStatus,
  issueQrToken,
  loginWithQrToken,
  listQrTokens,
  revokeQrToken,
} = require("../controller/qrAuth");
const { verfiyAdmin, verfiyToken } = require("../utils/verfy_user_token/verfy");
const { rateLimit } = require("../utils/rateLimit");

const router = express.Router();

// Password auth (paths are the ones the frontend already calls)
router.post("/Login", login);
router.post("/SignUp", verfiyAdmin, register);
router.post("/verfiyUser", verfiyUser);
router.post("/LogOut/:id", verfiyToken, logOut);

// QR login - flow A: approve on a logged-in phone
const sessionLimit = rateLimit({ windowMs: 60 * 1000, max: 10 });
const pollLimit = rateLimit({ windowMs: 60 * 1000, max: 90 });
router.post("/QrSession", sessionLimit, createQrSession);
router.post("/QrSession/Status", pollLimit, getQrSessionStatus);
router.post("/QrSession/Approve", verfiyToken, approveQrSession);
router.get("/QrSession/:code", verfiyToken, getQrSessionInfo);

// QR login - flow B: admin-issued QR
const tokenLoginLimit = rateLimit({ windowMs: 60 * 1000, max: 10 });
router.post("/QrToken/Issue", verfiyAdmin, issueQrToken);
router.post("/QrToken/Login", tokenLoginLimit, loginWithQrToken);
router.get("/QrToken", verfiyAdmin, listQrTokens);
router.delete("/QrToken/:id", verfiyAdmin, revokeQrToken);

module.exports = router;
