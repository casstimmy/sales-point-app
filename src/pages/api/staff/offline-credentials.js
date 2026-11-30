/**
 * GET /api/staff/offline-credentials
 *
 * Gives a till the hashed passcodes of every active staff member, so anyone can
 * sign in and sell when the internet is down. Only the bcrypt hashes are sent,
 * never the passcodes.
 *
 * Only a trusted till gets them: one with a signed-in session, or one that has
 * had a successful online sign-in before (the "pos-device" cookie set at login).
 * The middleware lets this path through because the route checks both cookies.
 */

import bcrypt from 'bcryptjs';
import { mongooseConnect } from '@/src/lib/mongoose';
import { Staff } from '@/src/models/Staff';
import {
  DEVICE_COOKIE,
  SESSION_COOKIE_NAME,
  readCookie,
  setDeviceCookie,
  verifyDeviceToken,
  verifySessionToken,
} from '@/src/lib/sessionAuth';

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const PLAIN_PIN = /^\d{4}$/;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  const session = verifySessionToken(readCookie(req, SESSION_COOKIE_NAME));
  const trustedDevice = verifyDeviceToken(readCookie(req, DEVICE_COOKIE));

  if (!session && !trustedDevice) {
    return res.status(401).json({
      success: false,
      code: 'DEVICE_NOT_TRUSTED',
      message: 'Sign in online once on this till to enable offline sign-in.',
    });
  }

  try {
    await mongooseConnect();

    if (session && !trustedDevice) {
      const sessionStaff = await Staff.findById(session.staffId).select('_id isActive').lean();
      if (!sessionStaff || sessionStaff.isActive === false) {
        return res.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'Please sign in again.' });
      }
    }

    const staffList = await Staff.find({ isActive: { $ne: false } }).select('_id password pin').lean();
    const credentials = [];

    for (const member of staffList) {
      const hashes = [];
      for (const field of ['password', 'pin']) {
        const value = String(member[field] || '').trim();
        if (BCRYPT_HASH.test(value)) {
          hashes.push(value);
        } else if (PLAIN_PIN.test(value)) {
          // Old account with a readable passcode (online sign-in accepts it too).
          // Send only a hash, and store the hash when the password field held it.
          const hashed = await bcrypt.hash(value, 10);
          if (field === 'password' || !member.password) {
            await Staff.updateOne({ _id: member._id }, { $set: { password: hashed } });
          }
          hashes.push(hashed);
        }
      }
      if (hashes.length) {
        credentials.push({ staffId: String(member._id), hashes: [...new Set(hashes)] });
      }
    }

    // Keep the till trusted for another year while it's in use.
    setDeviceCookie(res);

    return res.status(200).json({ success: true, issuedAt: new Date().toISOString(), credentials });
  } catch (error) {
    console.error('Offline credentials error:', error);
    return res.status(500).json({ success: false, message: 'Could not load staff passcodes' });
  }
}
