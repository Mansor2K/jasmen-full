const mongoose = require("mongoose");

// One document per user per day: the 5-minute grid built from that day's
// real-time readings plus the leak classifier's verdict.
const leakPredictionSchema = mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    date: { type: Date, required: true }, // local midnight of the analysed day (same as Consumption.date)
    status: { type: String, enum: ["ok", "failed", "skipped"], required: true },
    // 288 cumulative readings, one per 5 minutes. Kept so a failed run can be
    // retried and a new model can be re-run later, even though the raw
    // RealTimeReading rows are deleted after the daily rollup.
    readings: { type: [Number], default: [] },
    filledSlots: { type: Number, default: 0 }, // slots with no real reading (forward-filled)
    label: { type: Number },
    labelName: { type: String },
    isLeak: { type: Boolean },
    confidence: { type: Number },
    probabilities: { type: mongoose.Schema.Types.Mixed },
    warnings: { type: [String], default: [] },
    error: { type: String },
    alertedAt: { type: Date },
  },
  { timestamps: true }
);

leakPredictionSchema.index({ userId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model("LeakPrediction", leakPredictionSchema);
