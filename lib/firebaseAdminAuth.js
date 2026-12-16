import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

export function getFirebaseAdminAuth(serviceAccountRaw, projectId, context = 'staff account creation') {
  if (!serviceAccountRaw) {
    throw Object.assign(
      new Error(`Firebase Admin is not configured for ${context}. Configure FIREBASE_SERVICE_ACCOUNT on the server.`),
      { statusCode: 503 }
    )
  }

  let serviceAccount
  try {
    const raw = String(serviceAccountRaw).trim()
    serviceAccount = raw.startsWith('{')
      ? JSON.parse(raw)
      : JSON.parse(Buffer.from(raw, 'base64').toString('utf8'))
  } catch {
    throw Object.assign(new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON or base64-encoded JSON.'), {
      statusCode: 503
    })
  }

  const appName = `demargo-staff-admin-${projectId}`
  const adminApp = getApps().find((app) => app.name === appName) ||
    initializeApp({ credential: cert(serviceAccount), projectId }, appName)
  return getAuth(adminApp)
}
