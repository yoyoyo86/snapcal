// Shared by Vercel (default export) and local server.js (.analyze)
const SHAPE = `{"name": string (the dish name), "items": [{"name": string, "calories": number, "protein": number, "carbs": number, "fat": number}], "confidence": "low"|"medium"|"high"}`;
const PROMPT = `You are a nutrition analyst. Look at this photo of a meal and break it into its individual foods/components (e.g. Hainanese chicken rice -> "Poached white chicken", "Chicken rice", "Cucumber"). Aim for 1-6 items.
Estimate nutrition for the FULL visible portion of each item (macros in grams).
Respond with ONLY a JSON object, no prose, in this shape:
${SHAPE}
If there is no food in the image, return {"error": "No food detected"}.`;

function recalcPrompt(dish, items) {
  return `You are a nutrition analyst. The user corrected the food items in this meal photo${dish ? ` (dish: "${dish}")` : ''}.
Treat these names as ground truth, in this order: ${JSON.stringify(items)}.
Use the image to judge portion size, and estimate nutrition for the FULL visible portion of each item (macros in grams), reflecting the cooking method in each name (e.g. roasted vs steamed).
Respond with ONLY a JSON object, no prose, in this shape, with exactly ${items.length} items in the same order and with the same names:
${SHAPE}`;
}

async function analyze({ image, dish, items }) {
  const KEY = process.env.OPENROUTER_API_KEY;
  if (!KEY) throw new Error('OPENROUTER_API_KEY is not set');
  if (!/^data:image\/[a-z+]+;base64,/i.test(image || '')) throw new Error('Invalid image');
  const text = Array.isArray(items) && items.length ? recalcPrompt(dish, items.map(String)) : PROMPT;
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.MODEL || 'anthropic/claude-sonnet-4.5',
      max_tokens: 900,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: image } },
        { type: 'text', text },
      ] }],
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'API error');
  const m = /\{[\s\S]*\}/.exec(j.choices?.[0]?.message?.content || '');
  if (!m) throw new Error('Could not parse model response');
  const out = JSON.parse(m[0]);
  if (out.items) out.items = out.items.map(i => ({
    name: String(i.name || ''), calories: +i.calories || 0, protein: +i.protein || 0, carbs: +i.carbs || 0, fat: +i.fat || 0,
  }));
  return out;
}

const crypto = require('crypto');
const hits = new Map(); // best-effort per-instance rate limit
const LIMIT = 20, WINDOW = 60_000;
function limited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < WINDOW);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > LIMIT;
}
function passOk(given) {
  const want = process.env.APP_PASSCODE;
  if (!want) return true; // no passcode configured (local dev)
  const a = Buffer.from(String(given || '')), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!passOk(req.headers['x-passcode'])) return res.status(401).json({ error: 'Wrong passcode', code: 'passcode' });
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  if (limited(ip)) return res.status(429).json({ error: 'Too many requests — wait a minute and try again.' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (Array.isArray(body?.items) && body.items.length > 12) throw new Error('Too many items');
    res.status(200).json(await analyze(body || {}));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
module.exports.analyze = analyze;
