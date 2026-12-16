import {
  verifyFirebaseIdToken,
  getServiceAccountAccessToken,
  createFirestoreRestRepo
} from '../lib/firestoreRest.js'
import {
  resolveActorFromToken,
  executeWorkflowAction
} from '../lib/projectWorkflowHandlers.js'

export async function handleWorkflowHttpRequest(req, res) {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization || ''
    const match = String(authHeader).match(/^Bearer\s+(.+)$/i)
    if (!match) {
      return res.status(401).json({ ok: false, error: 'Missing Authorization Bearer token.' })
    }
    const idToken = match[1].trim()

    const projectId =
      process.env.FIREBASE_PROJECT_ID ||
      process.env.VITE_FIREBASE_PROJECT_ID ||
      'demargo-erms'

    const tokenPayload = await verifyFirebaseIdToken(idToken, projectId)

    let firestoreAccessToken = idToken
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      firestoreAccessToken = await getServiceAccountAccessToken(process.env.FIREBASE_SERVICE_ACCOUNT)
    }

    const repo = createFirestoreRestRepo({
      projectId,
      accessToken: firestoreAccessToken
    })

    const actor = await resolveActorFromToken(tokenPayload, repo, process.env)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const action = body.action || req.query?.action

    if (!action) {
      return res.status(400).json({ ok: false, error: 'Workflow action is required.' })
    }

    const result = await executeWorkflowAction({
      action,
      body,
      actor,
      repo,
      authAdmin: action === 'create_staff_account'
        ? async () => {
            const { getFirebaseAdminAuth } = await import('../lib/firebaseAdminAuth.js')
            return getFirebaseAdminAuth(process.env.FIREBASE_SERVICE_ACCOUNT, projectId)
          }
        : null
    })

    return res.status(200).json(result)
  } catch (err) {
    const status = err.statusCode || 500
    if (status >= 500) {
      console.error('[project-workflow] Server error:', err)
    }
    return res.status(status).json({
      ok: false,
      error: err.message || 'Internal workflow server error.',
      ...(err.reasons ? { reasons: err.reasons } : {})
    })
  }
}

export default handleWorkflowHttpRequest
