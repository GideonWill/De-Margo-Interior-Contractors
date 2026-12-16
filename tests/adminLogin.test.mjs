import test from 'node:test'
import assert from 'node:assert/strict'
import {
  handleAdminLoginRequest,
  isAdminPasscodeConfigured,
  matchesAdminPasscode
} from '../api/admin-login.js'

test('shared admin passcode must be configured with at least 12 characters', () => {
  assert.equal(isAdminPasscodeConfigured('0123456789ab'), true)
  assert.equal(isAdminPasscodeConfigured('short'), false)
  assert.equal(isAdminPasscodeConfigured(''), false)
})

test('passcode comparison only accepts exact matches', () => {
  assert.equal(matchesAdminPasscode('a-long-private-code', 'a-long-private-code'), true)
  assert.equal(matchesAdminPasscode('a-long-private-code ', 'a-long-private-code'), false)
  assert.equal(matchesAdminPasscode('wrong', 'a-long-private-code'), false)
})

test('admin login endpoint returns setup guidance when the server passcode is missing', async () => {
  const previous = process.env.ADMIN_PASSCODE
  delete process.env.ADMIN_PASSCODE
  const response = createResponse()

  try {
    await handleAdminLoginRequest(
      { method: 'POST', body: { passcode: 'anything' }, ip: 'test-missing-config' },
      response
    )
    assert.equal(response.statusCode, 503)
    assert.match(response.body.error, /Set ADMIN_PASSCODE on the server/)
  } finally {
    if (previous === undefined) delete process.env.ADMIN_PASSCODE
    else process.env.ADMIN_PASSCODE = previous
  }
})

test('wrong passcodes are rejected without issuing a Firebase token', async () => {
  const previous = process.env.ADMIN_PASSCODE
  process.env.ADMIN_PASSCODE = 'a-long-private-code'
  const response = createResponse()

  try {
    await handleAdminLoginRequest(
      { method: 'POST', body: { passcode: 'not-the-code' }, ip: 'test-wrong-code' },
      response
    )
    assert.equal(response.statusCode, 401)
    assert.deepEqual(response.body, { ok: false, error: 'The admin login code is incorrect.' })
  } finally {
    if (previous === undefined) delete process.env.ADMIN_PASSCODE
    else process.env.ADMIN_PASSCODE = previous
  }
})

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(value) {
      this.body = value
      return this
    }
  }
}
