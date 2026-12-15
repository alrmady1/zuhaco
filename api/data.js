import { ensureSchema, getAllData, getValue, isDataEmpty, setValue, setBulk, getSessionUserId, getBearerToken } from '../lib/db.js';

export default async function handler(req, res) {
  try {
    await ensureSchema();

    if (req.method === 'GET') {
      const userId = await getSessionUserId(getBearerToken(req));
      if (!userId) return res.status(401).json({ error: 'unauthorized' });
      // مرفق واحد عند الطلب (المرفقات مفصولة عن بقية البيانات ولا تُرسَل مع القائمة الكاملة)
      const attKey = req.query && req.query.key;
      if (attKey !== undefined) {
        if (typeof attKey !== 'string' || !attKey.startsWith('att:')) return res.status(400).json({ error: 'bad key' });
        const value = await getValue(attKey);
        if (value === undefined) return res.status(404).json({ error: 'not found' });
        return res.status(200).json({ value });
      }
      const data = await getAllData();
      return res.status(200).json(data);
    }

    if (req.method === 'POST') {
      const empty = await isDataEmpty();
      if (!empty) {
        const userId = await getSessionUserId(getBearerToken(req));
        if (!userId) return res.status(401).json({ error: 'unauthorized' });
      }
      const body = req.body || {};
      if (body.bulk && typeof body.bulk === 'object') {
        await setBulk(body.bulk);
        return res.status(200).json({ ok: true });
      }
      if (body.key) {
        if (typeof body.key === 'string' && body.key.startsWith('att:') && (typeof body.value !== 'string' || !body.value.startsWith('data:'))) {
          return res.status(400).json({ error: 'bad attachment' });
        }
        await setValue(body.key, body.value);
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: 'missing key or bulk' });
    }

    res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    console.error('data api error', e);
    res.status(500).json({ error: 'server error' });
  }
}
