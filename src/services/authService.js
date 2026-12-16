import {
  signInWithEmailAndPassword,
  signInWithCustomToken,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail
} from 'firebase/auth'
import { doc, getDoc } from 'firebase/firestore'
import { auth, db } from '../firebase'

const WORKFLOW_API_URL = '/api/project-workflow'

/**
 * Fetch authoritative staff/Director profile from the backend API.
 * Falls back to reading token claims / staff_users only if backend API is unreachable.
 */
export async function resolveVerifiedStaffSession(user) {
  if (!user || user.isAnonymous) {
    return null
  }

  const idToken = await user.getIdToken()

  try {
    const res = await fetch(WORKFLOW_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ action: 'whoami' })
    })

    const data = await res.json().catch(() => ({}))
    if (res.ok && data.ok && data.user) {
      return {
        ...data.user,
        idToken,
        backendVerified: true
      }
    }

    if (res.status === 401 || res.status === 403) {
      throw Object.assign(
        new Error(data.error || 'This account is not authorized to access Demargo Admin.'),
        { statusCode: res.status }
      )
    }

    throw new Error(data.error || `Workflow verification error (${res.status})`)
  } catch (err) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      throw err
    }

    // Check if local Vite server is running without dev:api (502/504/network error)
    const tokenResult = await user.getIdTokenResult().catch(() => null)
    const claimRole = String(tokenResult?.claims?.role || '').toLowerCase()
    let role = ['director', 'admin', 'staff'].includes(claimRole) ? claimRole : null
    let staffName = user.displayName || (user.email ? user.email.split('@')[0] : 'Staff')

    if (!role) {
      try {
        const snap = await getDoc(doc(db, 'staff_users', user.uid))
        if (snap.exists()) {
          const d = snap.data()
          if (d.active !== false && ['director', 'admin', 'staff'].includes(String(d.role || '').toLowerCase())) {
            role = String(d.role).toLowerCase()
            staffName = d.displayName || staffName
          }
        }
      } catch {
        // Ignore Firestore fallback read error
      }
    }

    if (!role) {
      throw new Error(
        'Workflow verification API is unavailable and no staff_users role record was found for this account. Run "npm run dev:all" locally or assign role in Firestore staff_users.'
      )
    }

    return {
      uid: user.uid,
      email: user.email || '',
      name: staffName,
      role,
      idToken,
      backendVerified: false
    }
  }
}

export async function loginStaffWithEmail(email, password) {
  const cleanEmail = String(email || '').trim()
  if (!cleanEmail || !password) {
    throw new Error('Email and password are required.')
  }

  const credential = await signInWithEmailAndPassword(auth, cleanEmail, password)
  try {
    const session = await resolveVerifiedStaffSession(credential.user)
    return session
  } catch (err) {
    await signOut(auth).catch(() => {})
    throw err
  }
}

export async function loginAdminWithPasscode(passcode) {
  if (typeof passcode !== 'string' || !passcode) {
    throw new Error('Enter the admin login code.')
  }

  const response = await fetch('/api/admin-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode })
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data.customToken) {
    throw new Error(data.error || `Admin sign-in failed (${response.status}).`)
  }

  const credential = await signInWithCustomToken(auth, data.customToken)
  try {
    return await resolveVerifiedStaffSession(credential.user)
  } catch (err) {
    await signOut(auth).catch(() => {})
    throw err
  }
}

export async function logoutStaff() {
  await signOut(auth)
}

export async function sendStaffPasswordReset(email) {
  const cleanEmail = String(email || '').trim()
  if (!cleanEmail) {
    throw new Error('Please enter your email address first.')
  }
  await sendPasswordResetEmail(auth, cleanEmail)
}

export async function getFreshStaffIdToken() {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady()
  }
  const user = auth.currentUser
  if (!user || user.isAnonymous) {
    throw new Error('Staff or Director authentication session is required.')
  }
  return user.getIdToken()
}

export function subscribeToStaffAuth(onSessionChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      onSessionChange({ user: null, error: null })
      return
    }
    try {
      const session = await resolveVerifiedStaffSession(user)
      onSessionChange({ user: session, error: null })
    } catch (err) {
      onSessionChange({ user: null, error: err.message || 'Authorization failed.' })
    }
  })
}

export function subscribeToAdminPasscodeAuth(onSessionChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user || user.isAnonymous) {
      onSessionChange({ user: null, error: null })
      return
    }
    try {
      const tokenResult = await user.getIdTokenResult()
      if (tokenResult.claims.sharedAdminPasscode !== true) {
        onSessionChange({ user: null, error: null })
        return
      }
      const session = await resolveVerifiedStaffSession(user)
      onSessionChange({ user: session, error: null })
    } catch (err) {
      onSessionChange({ user: null, error: err.message || 'Authorization failed.' })
    }
  })
}
