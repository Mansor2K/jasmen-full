const jwt = require("jsonwebtoken");
require("dotenv").config();

// Reuse the stored token only if it is still valid AND has more than
// MIN_REMAINING left, otherwise issue a fresh one. Reuse keeps one session
// working across the account's devices (validateToken requires the token to
// match the one stored on the Auth document).
const MIN_REMAINING_MS = 24 * 60 * 60 * 1000;

const issueSessionToken = async (authDoc) => {
  if (authDoc.token && authDoc.token !== "") {
    try {
      jwt.verify(authDoc.token, process.env.kEY_ENCRYPT);
      const exp = jwt.decode(authDoc.token)?.exp;
      if (exp && exp * 1000 - Date.now() > MIN_REMAINING_MS) {
        return authDoc.token;
      }
    } catch (e) {
      // expired or invalid -> issue a new one below
    }
  }

  const token = jwt.sign(
    { _id: authDoc._id, isAdmin: authDoc.isAdmin },
    process.env.kEY_ENCRYPT,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
  authDoc.token = token;
  await authDoc.save();
  return token;
};

// Same response shape as the password login.
const sendLoginResponse = (res, authDoc, token) => {
  const { __v, password, isAdmin, SearchEmail, ...other } = authDoc._doc;
  other.token = token;
  return res
    .header("access_token", token)
    .send({ role: "authenticated", user: other });
};

module.exports = { issueSessionToken, sendLoginResponse };
