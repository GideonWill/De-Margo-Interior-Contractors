import crypto from 'crypto'

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'

let cachedCerts = { certs: null, expiresAt: 0 }
let cachedServiceToken = { token: null, expiresAt: 0 }

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4))
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64')
}

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

async function fetchGoogleCerts() {
  const now = Date.now()
  if (cachedCerts.certs && now < cachedCerts.expiresAt) {
    return cachedCerts.certs
  }
  const res = await fetch(GOOGLE_CERTS_URL)
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public certificates (${res.status})`)
  }
  const cacheControl = res.headers.get('cache-control') || ''
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i)
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000
  const certs = await res.json()
  cachedCerts = {
    certs,
    expiresAt: now + maxAgeMs
  }
  return certs
}

/**
 * Cryptographically verify a Firebase Auth ID Token (RS256) against Google's public x509 certs.
 */
export async function verifyFirebaseIdToken(idToken, projectId) {
  if (!idToken || typeof idToken !== 'string') {
    throw Object.assign(new Error('Missing authentication token.'), { statusCode: 401 })
  }
  const parts = idToken.split('.')
  if (parts.length !== 3) {
    throw Object.assign(new Error('Malformed authentication token.'), { statusCode: 401 })
  }

  let header
  let payload
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'))
    payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'))
  } catch {
    throw Object.assign(new Error('Invalid token encoding.'), { statusCode: 401 })
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw Object.assign(new Error('Unsupported token algorithm or key ID.'), { statusCode: 401 })
  }

  const nowSec = Math.floor(Date.now() / 1000)
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw Object.assign(new Error('Authentication session has expired. Please sign in again.'), { statusCode: 401 })
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw Object.assign(new Error('Invalid token issued-at timestamp.'), { statusCode: 401 })
  }
  if (payload.aud !== projectId) {
    throw Object.assign(new Error('Token audience mismatch.'), { statusCode: 401 })
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw Object.assign(new Error('Token issuer mismatch.'), { statusCode: 401 })
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw Object.assign(new Error('Token subject missing.'), { statusCode: 401 })
  }

  const certs = await fetchGoogleCerts()
  const cert = certs[header.kid]
  if (!cert) {
    throw Object.assign(new Error('Unrecognized Firebase signing certificate.'), { statusCode: 401 })
  }

  const verifier = crypto.createVerify('RSA-SHA256')
  verifier.update(`${parts[0]}.${parts[1]}`)
  verifier.end()
  const signatureValid = verifier.verify(cert, base64UrlDecode(parts[2]))
  if (!signatureValid) {
    throw Object.assign(new Error('Invalid Firebase token signature.'), { statusCode: 401 })
  }

  return payload
}

/**
 * Exchange a Firebase Service Account JSON for a short-lived Google OAuth2 access token.
 */
export async function getServiceAccountAccessToken(serviceAccountRaw) {
  if (!serviceAccountRaw) return null
  const now = Date.now()
  if (cachedServiceToken.token && now < cachedServiceToken.expiresAt - 60000) {
    return cachedServiceToken.token
  }

  let sa
  try {
    if (typeof serviceAccountRaw === 'string') {
      const trimmed = serviceAccountRaw.trim()
      sa = trimmed.startsWith('{')
        ? JSON.parse(trimmed)
        : JSON.parse(Buffer.from(trimmed, 'base64').toString('utf8'))
    } else {
      sa = serviceAccountRaw
    }
  } catch {
    throw new Error('Invalid FIREBASE_SERVICE_ACCOUNT JSON/base64 configuration.')
  }

  if (!sa.client_email || !sa.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is missing client_email or private_key.')
  }

  const nowSec = Math.floor(now / 1000)
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
      aud: OAUTH_TOKEN_URL,
      exp: nowSec + 3600,
      iat: nowSec
    })
  )

  const unsignedJwt = `${header}.${claimSet}`
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(unsignedJwt)
  signer.end()
  const signature = base64UrlEncode(signer.sign(sa.private_key))
  const assertion = `${unsignedJwt}.${signature}`

  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    }).toString()
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Service account token exchange failed (${res.status}): ${errText}`)
  }

  const data = await res.json()
  cachedServiceToken = {
    token: data.access_token,
    expiresAt: now + (Number(data.expires_in || 3600) * 1000)
  }
  return data.access_token
}

/* ==========================================================================
   Firestore REST Value Serialization Helpers
   ========================================================================== */

export function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null }
  if (typeof val === 'boolean') return { booleanValue: val }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 }
    if (Number.isInteger(val)) return { integerValue: String(val) }
    return { doubleValue: val }
  }
  if (typeof val === 'string') return { stringValue: val }
  if (val instanceof Date) return { timestampValue: val.toISOString() }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } }
  }
  if (typeof val === 'object') {
    const fields = {}
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v)
      }
    }
    return { mapValue: { fields } }
  }
  return { stringValue: String(val) }
}

export function fromFirestoreValue(fv) {
  if (!fv || typeof fv !== 'object') return null
  if ('nullValue' in fv) return null
  if ('booleanValue' in fv) return fv.booleanValue
  if ('integerValue' in fv) return Number(fv.integerValue)
  if ('doubleValue' in fv) return Number(fv.doubleValue)
  if ('stringValue' in fv) return fv.stringValue
  if ('timestampValue' in fv) return fv.timestampValue
  if ('arrayValue' in fv) {
    return (fv.arrayValue.values || []).map(fromFirestoreValue)
  }
  if ('mapValue' in fv) {
    const out = {}
    for (const [k, v] of Object.entries(fv.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v)
    }
    return out
  }
  return null
}

export function fromFirestoreDoc(docObj) {
  if (!docObj?.name) return null
  const segments = docObj.name.split('/')
  const id = segments[segments.length - 1]
  const data = {}
  for (const [k, v] of Object.entries(docObj.fields || {})) {
    data[k] = fromFirestoreValue(v)
  }
  return { id, ...data }
}

export function toFirestoreFields(obj) {
  const fields = {}
  for (const [k, v] of Object.entries(obj || {})) {
    if (k === 'id' || v === undefined) continue
    fields[k] = toFirestoreValue(v)
  }
  return fields
}

/**
 * Create a Firestore REST repository client supporting atomic read-write transactions.
 */
export function createFirestoreRestRepo({ projectId, accessToken }) {
  const baseRoot = `projects/${projectId}/databases/(default)/documents`
  const apiBase = `https://firestore.googleapis.com/v1/${baseRoot}`

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  }

  const docPath = (collection, id) => `${baseRoot}/${collection}/${id}`

  const apiFetch = async (url, options = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: { ...headers, ...(options.headers || {}) }
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { raw: text }
    }
    if (!res.ok) {
      const msg = json?.error?.message || `Firestore REST error (${res.status})`
      const err = new Error(msg)
      err.statusCode = res.status
      err.firestoreStatus = json?.error?.status
      throw err
    }
    return json
  }

  const getDoc = async (collection, id, transaction = null) => {
    const qs = transaction ? `?transaction=${encodeURIComponent(transaction)}` : ''
    try {
      const docObj = await apiFetch(`${apiBase}/${collection}/${encodeURIComponent(id)}${qs}`)
      return fromFirestoreDoc(docObj)
    } catch (err) {
      if (err.statusCode === 404) return null
      throw err
    }
  }

  const listCollection = async (collection) => {
    const items = []
    let pageToken = ''
    do {
      const qs = pageToken ? `?pageSize=500&pageToken=${encodeURIComponent(pageToken)}` : '?pageSize=500'
      const data = await apiFetch(`${apiBase}/${collection}${qs}`)
      for (const d of data.documents || []) {
        items.push(fromFirestoreDoc(d))
      }
      pageToken = data.nextPageToken || ''
    } while (pageToken)
    return items
  }

  const queryByField = async (collection, field, value, transaction = null) => {
    const body = {
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: {
          fieldFilter: {
            field: { fieldPath: field },
            op: 'EQUAL',
            value: toFirestoreValue(value)
          }
        }
      }
    }
    if (transaction) body.transaction = transaction
    const results = await apiFetch(`${apiBase}:runQuery`, {
      method: 'POST',
      body: JSON.stringify(body)
    })
    return (results || [])
      .filter((r) => r.document)
      .map((r) => fromFirestoreDoc(r.document))
  }

  const generateId = (prefix = 'doc') => `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`

  const runTransaction = async (fn) => {
    const begin = await apiFetch(`${apiBase}:beginTransaction`, {
      method: 'POST',
      body: JSON.stringify({ options: { readWrite: {} } })
    })
    const transaction = begin.transaction
    const writes = []

    const tx = {
      getDoc: (collection, id) => getDoc(collection, id, transaction),
      queryByField: (collection, field, value) => queryByField(collection, field, value, transaction),
      createDoc: (collection, id, data) => {
        const docId = id || generateId(collection.slice(0, 4))
        writes.push({
          update: {
            name: docPath(collection, docId),
            fields: toFirestoreFields(data)
          },
          currentDocument: { exists: false }
        })
        return docId
      },
      setDoc: (collection, id, data) => {
        writes.push({
          update: {
            name: docPath(collection, id),
            fields: toFirestoreFields(data)
          }
        })
      },
      updateFields: (collection, id, partialData) => {
        const fieldPaths = Object.keys(partialData).filter((k) => k !== 'id' && partialData[k] !== undefined)
        if (fieldPaths.length === 0) return
        writes.push({
          update: {
            name: docPath(collection, id),
            fields: toFirestoreFields(partialData)
          },
          updateMask: { fieldPaths },
          currentDocument: { exists: true }
        })
      },
      deleteDoc: (collection, id) => {
        writes.push({
          delete: docPath(collection, id)
        })
      }
    }

    try {
      const result = await fn(tx)
      if (writes.length > 0) {
        await apiFetch(`${apiBase}:commit`, {
          method: 'POST',
          body: JSON.stringify({ transaction, writes })
        })
      } else {
        await apiFetch(`${apiBase}:rollback`, {
          method: 'POST',
          body: JSON.stringify({ transaction })
        }).catch(() => {})
      }
      return result
    } catch (err) {
      await apiFetch(`${apiBase}:rollback`, {
        method: 'POST',
        body: JSON.stringify({ transaction })
      }).catch(() => {})
      throw err
    }
  }

  return {
    getDoc: (collection, id) => getDoc(collection, id),
    listCollection,
    queryByField: (collection, field, value) => queryByField(collection, field, value),
    runTransaction
  }
}
