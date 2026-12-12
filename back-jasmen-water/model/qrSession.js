const mongoose = require("mongoose");

// Flow A - "approve on phone". The login page creates a session and shows a QR
// containing `code`. A logged-in phone scans it and approves. The login page
// then collects the session with `secret`, which only it knows (only a hash is
// stored), so a photographed QR code alone can never be redeemed.
const qrSessionSchema = mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    secretHash: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "approved", "consumed"],
      default: "pending",
    },
    authId: { type: mongoose.Schema.Types.ObjectId, ref: "Auth" },
    approvedAt: { type: Date },
    requestIp: { type: String },
    requestUserAgent: { type: String },
    // Mongo removes the document 10 minutes after it expires
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 600 } },
  },
  { timestamps: true }
);

module.exports = mongoose.model("QrSession", qrSessionSchema);
