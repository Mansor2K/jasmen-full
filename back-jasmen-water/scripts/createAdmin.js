require("dotenv").config();
require("../mongo_connection/mongo");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Auth = require("../model/auth");
const User = require("../model/user");

/**
 * Creates an admin account directly in the database.
 * Use it for the very first admin (the /SignUp route now requires an admin),
 * or to recover access if every admin account is lost.
 *
 * Usage (the password is read from the environment so it does not end up
 * in the command-line arguments or shell history of other users):
 *
 *   ADMIN_NAME="Admin" ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="a-long-password" \
 *     npm run create:admin
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const run = async () => {
  const name = (process.env.ADMIN_NAME || "Admin").trim();
  const rawEmail = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!rawEmail || !EMAIL_PATTERN.test(rawEmail.trim())) {
    throw new Error("ADMIN_EMAIL is missing or not a valid email address");
  }
  if (!password || password.length < 8) {
    throw new Error("ADMIN_PASSWORD is missing or shorter than 8 characters");
  }

  const email = rawEmail.trim().toLowerCase();

  await mongoose.connection.asPromise();

  const exists =
    (await Auth.findOne({ $or: [{ email }, { SearchEmail: email }] })) ||
    (await User.findOne({ $or: [{ email }, { SearchEmail: email }] }));
  if (exists) {
    throw new Error(`An account with ${email} already exists`);
  }

  const hash = bcrypt.hashSync(password, bcrypt.genSaltSync(10));
  const admin = await new Auth({
    userName: name,
    email,
    SearchEmail: email,
    password: hash,
    isAdmin: true,
    token: "",
  }).save();

  console.log(`Admin created: ${admin.email} (id ${admin._id})`);
};

run()
  .catch((error) => {
    console.error("Failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
