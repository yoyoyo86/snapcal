// Shared by Vercel (default export) and local server.js (.analyze)
const SHAPE = `{"name": string (the dish name), "items": [{"name": string, "calories": number, "protein": number, "carbs": number, "fat": number}], "confidence": "low"|"medium"|"high"}`;
const PROMPT = `You are a nutrition analyst. Look at this photo of a meal and break it into its individual foods/components (e.g. Hainanese chicken rice -> "Poached white chicken", "Chicken rice", "Cucumber"). Aim for 1-6 items.
Estimate nutrition for the FULL visible portion of each item (macros in grams).
Respond with ONLY a JSON object, no prose, in this shape:
${SHAPE}
If there is no food in the image, return {"error": "No food detected"}.`;

const clip = (x, n) => String(x ?? '').replace(/[\r\n]+/g, ' ').slice(0, n);
function extras(note, hints) {
  let out = '';
  if (note) out += `\nThe user added this note about the meal — follow it when estimating: "${clip(note, 200)}".`;
  const hs = (Array.isArray(hints) ? hints : []).slice(0, 12).filter(h => h && h.from && h.to);
  if (hs.length) out += `\nThe user has corrected your food naming before. When you see the same or a very similar food, use their preferred name: ${hs.map(h => `"${clip(h.from, 60)}" -> "${clip(h.to, 60)}"`).join('; ')}.`;
  return out;
}

function recalcPrompt(dish, items, note, nPhotos = 1) {
  return `You are a nutrition analyst. The user corrected the food items in this meal photo${dish ? ` (dish: "${dish}")` : ''}.
Treat these names as ground truth, in this order: ${JSON.stringify(items)}.
${nPhotos > 1 ? `The ${nPhotos} photos show different parts of the SAME meal; use whichever photo shows each item. ` : ''}Use the image${nPhotos > 1 ? 's' : ''} to judge portion size, and estimate nutrition for the FULL visible portion of each item (macros in grams), reflecting the cooking method in each name (e.g. roasted vs steamed).
Respond with ONLY a JSON object, no prose, in this shape, with exactly ${items.length} items in the same order and with the same names:
${SHAPE}${extras(note)}`;
}

async function analyze({ image, images, dish, items, note, hints }) {
  const KEY = process.env.OPENROUTER_API_KEY;
  if (!KEY) throw new Error('OPENROUTER_API_KEY is not set');
  const list = (Array.isArray(images) && images.length ? images : [image]).slice(0, 3);
  if (!list.every(u => /^data:image\/[a-z+]+;base64,/i.test(u || ''))) throw new Error('Invalid image');
  const text = Array.isArray(items) && items.length ? recalcPrompt(dish, items.map(x => clip(x, 80)), note, list.length) : PROMPT + extras(note, hints);
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.MODEL || 'anthropic/claude-haiku-5.5',
      max_tokens: 1500,
      reasoning: { enabled: false },   // hidden 'thinking' tokens were eating the output budget and truncating the JSON
      messages: [{ role: 'user', content: [
        ...list.map(url => ({ type: 'image_url', image_url: { url } })),
        { type: 'text', text },
      ] }],
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'API error');
  const choice = j.choices?.[0];
  const raw = choice?.message?.content;
  const content = Array.isArray(raw) ? raw.map(p => p.text || '').join('') : (raw || '');
  const m = /\{[\s\S]*\}/.exec(content);
  if (!m) throw new Error(choice?.finish_reason === 'length' ? 'The AI ran out of space before finishing — please try again.' : 'The AI gave no usable answer — please try again.');
  let out;
  try { out = JSON.parse(m[0]); } catch { throw new Error('The AI gave an unreadable answer — please try again.'); }
  if (!out.error && !Array.isArray(out.items)) throw new Error('The AI gave an unexpected answer — please try again.');
  if (Array.isArray(items) && items.length && out.items.length !== items.length) throw new Error('The AI returned a mismatched answer — please try again.');
  if (out.items) out.items = out.items.map(i => ({
    name: String(i.name || ''), calories: +i.calories || 0, protein: +i.protein || 0, carbs: +i.carbs || 0, fat: +i.fat || 0,
  }));
  return out;
}

const hits = new Map(); // best-effort per-instance rate limit, keyed by user id
const LIMIT = 20, WINDOW = 60_000;
function limited(key) {
  const now = Date.now(), arr = (hits.get(key) || []).filter(t => now - t < WINDOW);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > LIMIT;
}

// Verify the caller's Supabase session token; returns the user id or null.
async function authUser(req) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return process.env.ALLOW_NO_AUTH === '1' ? 'dev' : null;
  const auth = req.headers.authorization || '';
  if (!/^Bearer \S+/.test(auth)) return null;
  try {
    const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, authorization: auth } });
    return r.ok ? (await r.json()).id || null : null;
  } catch { return null; }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) && process.env.ALLOW_NO_AUTH !== '1')
    return res.status(500).json({ error: 'Server is not configured (missing SUPABASE_URL / SUPABASE_ANON_KEY).' });
  const uid = await authUser(req);
  if (!uid) return res.status(401).json({ error: 'Please sign in', code: 'auth' });
  if (limited(uid)) return res.status(429).json({ error: 'Too many requests — wait a minute and try again.' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (Array.isArray(body?.items) && body.items.length > 12) throw new Error('Too many items');
    res.status(200).json(await analyze(body || {}));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
module.exports.analyze = analyze;
