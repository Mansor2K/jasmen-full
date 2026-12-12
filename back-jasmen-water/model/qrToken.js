const mongoose = require("mongoose");

// Flow B - admin-issued QR. Only the SHA-256 of the token is stored; the raw
// token exists only in the QR the admin receives once.
const qrTokenSchema = mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    authId: { type: mongoose.Schema.Types.ObjectId, ref: "Auth", required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Auth", required: true },
    label: { type: String, default: "" },
    singleUse: { type: Boolean, default: true },
    usedAt: { type: Date, default: null },
    lastUsedAt: { type: Date, default: null },
    revoked: { type: Boolean, default: false },
    // Mongo removes the document 30 days after it expires (kept for auditing)
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 60 * 60 * 24 * 30 } },
  },
  { timestamps: true }
);

module.exports = mongoose.model("QrToken", qrTokenSchema);
