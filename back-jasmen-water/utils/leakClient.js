require("dotenv").config();

// Calls the Python leak service (ai/server.py). Throws on failure; errors that
// mean "service not reachable / too slow" carry err.unreachable = true.
const callLeakService = async (samples) => {
  const base = (process.env.LEAK_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
  const timeoutMs = Number(process.env.LEAK_SERVICE_TIMEOUT_MS) || 10000;
  const token = process.env.LEAK_SERVICE_TOKEN;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetch(`${base}/predict`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-Leak-Token": token } : {}),
        },
        body: JSON.stringify({ samples }),
        signal: controller.signal,
      });
    } catch (e) {
      const err = new Error(`leak service unreachable: ${e.cause?.code || e.name}`);
      err.unreachable = true;
      throw err;
    }
    if (!res.ok) throw new Error(`leak service returned HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !Array.isArray(data.results)) throw new Error("leak service returned an unexpected body");
    return data.results;
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { callLeakService };
