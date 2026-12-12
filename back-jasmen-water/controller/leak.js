const mongoose = require("mongoose");
const LeakPrediction = require("../model/leakPrediction");
const User = require("../model/user");
const Auth = require("../model/auth");
const { rerunStoredPrediction } = require("../utils/leakPipeline");

// Routes use the User id, but the verfiy guard also lets a resident pass with
// their Auth id; resolve either to the User id the predictions are stored under.
const resolveUserId = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  if (await User.exists({ _id: id })) return id;
  const authDoc = await Auth.findById(id).select("email").lean();
  if (!authDoc) return null;
  const u = await User.findOne({ email: authDoc.email }).select("_id").lean();
  return u ? String(u._id) : null;
};

const parseDay = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])); // local midnight, like Consumption.date
  return Number.isNaN(d.getTime()) ? null : d;
};

// The 288-point grid is bulky and only needed for retries, so it is not returned.
const PROJECTION = "-readings -__v";

// GET /consumption/v1/GetLeakPrediction/:userId?date=YYYY-MM-DD | ?limit=7
const getLeakPrediction = async (req, res) => {
  try {
    const userId = await resolveUserId(req.params.userId);
    if (!userId) return res.status(404).json({ message: "User not found" });

    if (req.query.date) {
      const day = parseDay(req.query.date);
      if (!day) return res.status(400).json({ message: "date must be YYYY-MM-DD" });
      const doc = await LeakPrediction.findOne({ userId, date: day }).select(PROJECTION).lean();
      if (!doc) return res.status(404).json({ message: "No leak prediction for that date" });
      return res.json(doc);
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 7, 1), 90);
    const docs = await LeakPrediction.find({ userId }).select(PROJECTION).sort({ date: -1 }).limit(limit).lean();
    res.json({ userId, predictions: docs });
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

// POST /consumption/v1/RetryLeakPrediction/:userId?date=YYYY-MM-DD   (admin)
const retryLeakPrediction = async (req, res) => {
  try {
    const userId = await resolveUserId(req.params.userId);
    const day = parseDay(req.query.date);
    if (!userId) return res.status(404).json({ message: "User not found" });
    if (!day) return res.status(400).json({ message: "date=YYYY-MM-DD is required" });

    const doc = await LeakPrediction.findOne({ userId, date: day });
    if (!doc || doc.readings.length !== 288) {
      return res.status(404).json({ message: "No stored readings for that date" });
    }
    const updated = await rerunStoredPrediction(doc);
    const { readings, __v, ...out } = updated.toObject();
    res.json(out);
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

module.exports = { getLeakPrediction, retryLeakPrediction };
