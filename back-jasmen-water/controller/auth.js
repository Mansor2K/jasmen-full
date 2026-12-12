const auth = require("../model/auth");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
const User = require("../model/user");
const { validateToken } = require("../utils/verfy_user_token/verfy");
const { issueSessionToken, sendLoginResponse } = require("../utils/session");
require("dotenv").config();


// Creates an ADMIN account. The route is protected by verfiyAdmin, so only an
// existing admin can call it. Residents are created through AddUser instead.
// The first admin is created with: npm run create:admin
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const register = async (req, res) => {
  try {
    const { userName, password } = req.body || {};
    const rawEmail = req.body && req.body.email;

    if (typeof rawEmail !== "string" || !EMAIL_PATTERN.test(rawEmail.trim())) {
      return res.status(400).json({ error: "Invalid email address" });
    }
    if (typeof userName !== "string" || userName.trim() === "") {
      return res.status(400).json({ error: "userName is required" });
    }
    if (typeof password !== "string" || password.length < 8) {
      return res
        .status(400)
        .json({ error: "Password must be at least 8 characters" });
    }

    const email = rawEmail.trim().toLowerCase();

    // The email must be free in BOTH collections (login looks in Auth, then User)
    const emailExists =
      (await auth.findOne({ $or: [{ email }, { SearchEmail: email }] })) ||
      (await User.findOne({ $or: [{ email }, { SearchEmail: email }] }));
    if (emailExists) {
      return res.status(409).json({ error: "email already exist" });
    }

    const hash = bcrypt.hashSync(password, bcrypt.genSaltSync(10));

    const admin = await new auth({
      email,
      SearchEmail: email,
      password: hash,
      userName: userName.trim(),
      isAdmin: true, // never taken from the request body
      token: "",
    }).save();

    // Never return the password hash or token
    res.status(201).json({
      _id: admin._id,
      userName: admin.userName,
      email: admin.email,
      isAdmin: admin.isAdmin,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};


const login = async (req, res) => {
  try {
    let user = await auth.findOne({ email: req.body.email });
    if (!user) {
      user = await User.findOne({ email: req.body.email });

      if (!user) {
        return res.status(404).json({ msg: "email not valid" });
      }

    }

    const isPassword = await bcrypt.compare(req.body.password, user.password);
    if (!isPassword) {
      return res.status(401).json({ msg: "password not valid" });
    }

    const token = await issueSessionToken(user);
    return sendLoginResponse(res, user, token);

  } catch (error) {
    return res.status(400).json({ msg: "error in login" });
  }
};


const logOut = async (req, res) => {
  try {
    const { id } = req.params;

    // A user may only log themselves out (admins may log out anyone)
    if (req.user.isAdmin !== true && String(req.user._id) !== String(id)) {
      return res.status(403).json({ message: "Not authorized" });
    }

    // Find the user by ID and update the token
    const updatedUser = await auth.findByIdAndUpdate(
      id,
      { token: "" },
      { new: true } // Returns the updated document
    );

    if (!updatedUser) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({ message: "Token reset successfully" });
  } catch (error) {
    res.status(500).json({ message: "Server error", error });
  }
};

const verfiyUser = async (req, res) => {
  const { token } = req.body;

  if (!token) {
    return res.status(400).json({ message: "Token is required" });
  }

  try {
    // Signature + expiry + must match the token stored for the account
    const session = await validateToken(token);
    if (!session) {
      return res.status(401).json({ role: "not authenticated" });
    }

    const user = await auth.findOne({ token });

    if (!user) {
      return res.status(404).json({ role: "not authenticated" });
    }
    const { __v, updatedAt, isAdmin, password, ...other } = user._doc;

    res.status(200).json({ role: "authenticated", other });
  } catch (error) {
    res.status(500).json({ message: "Internal server error", error });
  }
};



module.exports = { login, register, logOut, verfiyUser };
