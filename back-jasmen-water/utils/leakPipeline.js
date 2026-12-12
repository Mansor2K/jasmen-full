const LeakPrediction = require("../model/leakPrediction");
const User = require("../model/user");
const { callLeakService } = require("./leakClient");
const { sendEmail } = require("./nodeMailr");

const SLOT_MS = 5 * 60 * 1000;
const N_SLOTS = 288; // 24h / 5min - what the model expects

// ---------------------------------------------------------------------------
// Pure: turn one day of irregular readings into 288 evenly spaced cumulative
// values. Slot i covers (dayStart + i*5min, dayStart + (i+1)*5min]; its value is
// the last reading at or before the slot's end. Slots with no reading of their
// own are forward-filled (usage 0), and slots before the first reading take the
// first reading's value. `readings` must be sorted by readingTime and lie
// inside the day. Returns null when there are no readings.
// ---------------------------------------------------------------------------
const buildDailyGrid = (readings, dayStart) => {
  if (!readings || readings.length === 0) return null;

  const start = new Date(dayStart).getTime();
  const grid = new Array(N_SLOTS).fill(null);
  let filledSlots = 0;
  let j = 0;
  let last = null;

  for (let i = 0; i < N_SLOTS; i++) {
    const slotStart = start + i * SLOT_MS;
    const slotEnd = slotStart + SLOT_MS;
    let hadReading = false;
    while (j < readings.length && new Date(readings[j].readingTime).getTime() <= slotEnd) {
      if (new Date(readings[j].readingTime).getTime() > slotStart) hadReading = true;
      last = Number(readings[j].consumption);
      j++;
    }
    grid[i] = last;
    if (!hadReading) filledSlots++;
  }

  const firstKnown = grid.find((v) => v !== null);
  if (firstKnown === undefined || !grid.every((v) => v === null || Number.isFinite(v))) return null;
  for (let i = 0; i < N_SLOTS && grid[i] === null; i++) grid[i] = firstKnown;

  return { readings: grid, filledSlots };
};

// ---------------------------------------------------------------------------
// Used by the midnight job. NEVER throws: a failure here must not stop the
// daily rollup or the deletion of processed readings. The grid is stored even
// when the service is down, so the prediction can be retried later.
// ---------------------------------------------------------------------------
let serviceDownUntil = 0; // after a connection failure skip calls for a minute

const classify = async (grid) => {
  const [result] = await callLeakService([{ id: "sample", readings: grid }]);
  return result;
};

const applyResult = (result) =>
  result && result.ok
    ? {
        status: "ok",
        label: result.label,
        labelName: result.label_name,
        isLeak: result.is_leak,
        confidence: result.confidence,
        probabilities: result.probabilities,
        warnings: result.warnings || [],
        error: undefined,
      }
    : { status: "failed", error: (result && result.error) || "no result" };

const maybeAlert = async (userId, dayStart, doc) => {
  const minConfidence = Number(process.env.LEAK_ALERT_MIN_CONFIDENCE) || 0.7;
  // Minor leak (1) is the model's weakest class: stored, but never e-mailed.
  if (doc.status !== "ok" || ![2, 3].includes(doc.label) || doc.confidence < minConfidence || doc.alertedAt) return;
  const user = await User.findById(userId).select("email userName").lean();
  if (!user || !user.email) return;
  const kind = doc.label === 3 ? "a continuous leak" : "an intermittent leak";
  await sendEmail(
    user.email,
    `Possible water leak detected for ${user.userName}`,
    `Dear ${user.userName},\n\nOur system detected signs of ${kind} in your water usage on ${new Date(dayStart).toDateString()} (confidence ${Math.round(doc.confidence * 100)}%).\nPlease check your pipes and fixtures.\n\nBest regards,\nWater Management System`
  );
  await LeakPrediction.updateOne({ _id: doc._id }, { alertedAt: new Date() });
};

const runDailyLeakPrediction = async ({ userId, dayStart, readings }) => {
  try {
    const built = buildDailyGrid(readings, dayStart);
    if (!built) return null;

    const maxFilled = Number(process.env.LEAK_MAX_FILLED_RATIO) || 0.5;
    const base = { userId, date: dayStart, readings: built.readings, filledSlots: built.filledSlots };

    let fields;
    if (built.filledSlots / N_SLOTS > maxFilled) {
      fields = {
        status: "skipped",
        error: `only ${N_SLOTS - built.filledSlots} of ${N_SLOTS} five-minute slots had a reading`,
      };
    } else if (Date.now() < serviceDownUntil) {
      fields = { status: "failed", error: "leak service unreachable (skipped)" };
    } else {
      try {
        fields = applyResult(await classify(built.readings));
      } catch (e) {
        if (e.unreachable) serviceDownUntil = Date.now() + 60 * 1000;
        fields = { status: "failed", error: e.message };
      }
    }

    const doc = await LeakPrediction.findOneAndUpdate(
      { userId, date: dayStart },
      { $set: { ...base, ...fields } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    try {
      await maybeAlert(userId, dayStart, doc);
    } catch (e) {
      console.error("Leak alert e-mail failed:", e.message);
    }
    console.log(`Leak prediction for user ${userId}: ${doc.status}${doc.labelName ? " / " + doc.labelName : ""}`);
    return doc;
  } catch (e) {
    console.error(`Leak prediction error for user ${userId}:`, e);
    return null;
  }
};

// Re-run the classifier on a stored grid (admin retry / after a model update).
const rerunStoredPrediction = async (doc) => {
  let fields;
  try {
    fields = applyResult(await classify(doc.readings));
  } catch (e) {
    fields = { status: "failed", error: e.message };
  }
  const updated = await LeakPrediction.findByIdAndUpdate(doc._id, { $set: fields }, { new: true });
  try {
    await maybeAlert(doc.userId, doc.date, updated);
  } catch (e) {
    console.error("Leak alert e-mail failed:", e.message);
  }
  return updated;
};

module.exports = { buildDailyGrid, runDailyLeakPrediction, rerunStoredPrediction, N_SLOTS, SLOT_MS };
