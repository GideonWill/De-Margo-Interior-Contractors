import express from 'express'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import { timingSafeEqual } from 'node:crypto'
import { getFirebaseAdminAuth } from '../lib/firebaseAdminAuth.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
dotenv.config({ path: path.join(__dirname, '..', '.env.local') })
dotenv.config({ path: path.join(__dirname, '..', '.env') })

const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_MS = 15 * 60 * 1000
const failedAttempts = new Map()

export function isAdminPasscodeConfigured(passcode) {
  return typeof passcode === 'string' && passcode.length >= 12
}

export function matchesAdminPasscode(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || provided.length > 256) {
    return false
  }
  const providedBytes = Buffer.from(provided, 'utf8')
  const expectedBytes = Buffer.from(expected, 'utf8')
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes)
}

function getAttemptRecord(ip) {
  const now = Date.now()
  if (failedAttempts.size >= 5000 && !failedAttempts.has(ip)) {
    for (const [key, record] of failedAttempts) {
      if (now - record.startedAt >= LOCKOUT_MS) failedAttempts.delete(key)
    }
    if (failedAttempts.size >= 5000) {
      failedAttempts.delete(failedAttempts.keys().next().value)
    }
  }
  const existing = failedAttempts.get(ip)
  if (!existing || now - existing.startedAt >= LOCKOUT_MS) {
    const fresh = { startedAt: now, count: 0, lockedUntil: 0 }
    failedAttempts.set(ip, fresh)
    return fresh
  }
  return existing
}

export async function handleAdminLoginRequest(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }

  const expected = process.env.ADMIN_PASSCODE
  if (!isAdminPasscodeConfigured(expected)) {
    return res.status(503).json({
      ok: false,
      error: 'Admin passcode is not configured. Set ADMIN_PASSCODE on the server to a value of at least 12 characters.'
    })
  }

  const ip = String(req.ip || req.socket?.remoteAddress || 'unknown')
  const attempts = getAttemptRecord(ip)
  if (attempts.lockedUntil > Date.now()) {
    return res.status(429).json({ ok: false, error: 'Too many attempts. Try again in 15 minutes.' })
  }

  const supplied = req.body && typeof req.body.passcode === 'string' ? req.body.passcode : ''
  if (!matchesAdminPasscode(supplied, expected)) {
    attempts.count += 1
    if (attempts.count >= MAX_FAILED_ATTEMPTS) {
      attempts.lockedUntil = Date.now() + LOCKOUT_MS
    }
    return res.status(401).json({ ok: false, error: 'The admin login code is incorrect.' })
  }

  failedAttempts.delete(ip)
  try {
    const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'demargo-erms'
    const authAdmin = getFirebaseAdminAuth(
      process.env.FIREBASE_SERVICE_ACCOUNT,
      projectId,
      'shared admin passcode sign-in'
    )
    const customToken = await authAdmin.createCustomToken('demargo-shared-admin', {
      role: 'admin',
      name: 'Shared Admin',
      sharedAdminPasscode: true
    })
    return res.status(200).json({ ok: true, customToken })
  } catch (err) {
    console.error('[admin-login] Sign-in setup error:', err)
    return res.status(err.statusCode || 500).json({
      ok: false,
      error: err.statusCode === 503
        ? err.message
        : 'Could not complete admin sign-in. Check the server Firebase Admin configuration.'
    })
  }
}

const app = express()
app.use(express.json({ limit: '2kb' }))
app.all('/', handleAdminLoginRequest)

export default app
