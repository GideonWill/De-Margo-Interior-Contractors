import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildClientAnalytics,
  getProjectMonthKey,
  isContractedProject
} from '../src/utils/clientAnalytics.js'

const makeProject = (overrides = {}) => ({
  clientName: 'Client',
  clientEmail: 'client@example.com',
  projectTitle: 'Interior project',
  status: 'installation',
  totalAmount: 12000,
  createdAt: '2026-10-12T10:00:00.000Z',
  ...overrides
})

test('Client analytics separates threshold bands, omits unpriced work, and counts repeat clients across history', () => {
  const projects = [
    makeProject({ id: 'oct-high' }),
    makeProject({
      id: 'sep-low',
      totalAmount: 5000,
      createdAt: '2026-09-10T10:00:00.000Z'
    }),
    makeProject({
      id: 'past-unpriced-repeat',
      totalAmount: 0,
      createdAt: '2026-08-10T10:00:00.000Z'
    }),
    makeProject({
      id: 'oct-exact',
      clientName: 'Exact Client',
      clientEmail: 'exact@example.com',
      totalAmount: 10000,
      status: 'completed'
    }),
    makeProject({
      id: 'oct-unpriced',
      clientName: 'Unpriced Client',
      clientEmail: 'unpriced@example.com',
      totalAmount: 0,
      status: 'fabric'
    }),
    makeProject({
      id: 'oct-approved-estimate',
      clientName: 'Approved Client',
      clientEmail: 'approved@example.com',
      totalAmount: 9000,
      status: 'estimate',
      estimateApproved: true
    }),
    makeProject({
      id: 'pending-estimate',
      clientName: 'Prospect',
      clientEmail: 'prospect@example.com',
      totalAmount: 25000,
      status: 'estimate',
      estimateApproved: false
    }),
    makeProject({
      id: 'cancelled-project',
      clientName: 'Cancelled Client',
      clientEmail: 'cancelled@example.com',
      status: 'cancelled'
    })
  ]

  const analytics = buildClientAnalytics(projects, '2026-10')

  assert.equal(analytics.monthProjectCount, 4)
  assert.equal(analytics.monthClientCount, 4)
  assert.equal(analytics.highValueProjects.length, 1)
  assert.equal(analytics.highValueClients, 1)
  assert.equal(analytics.lowValueProjects.length, 1)
  assert.equal(analytics.exactThresholdProjects.length, 1)
  assert.equal(analytics.unpricedProjectCount, 1)
  assert.equal(analytics.repeatClientCount, 1)
  assert.equal(analytics.repeatClients[0].clientEmail, 'client@example.com')
  assert.equal(analytics.repeatClients[0].projectCount, 3)
})

test('Client analytics supports Firestore timestamps and excludes unapproved estimate-only records', () => {
  assert.equal(getProjectMonthKey({ toDate: () => new Date('2026-10-31T23:00:00.000Z') }), '2026-10')
  assert.equal(isContractedProject(makeProject({ status: 'estimate', estimateApproved: false })), false)
  assert.equal(isContractedProject(makeProject({ status: 'estimate', estimateStatus: 'approved' })), true)

  const analytics = buildClientAnalytics([
    makeProject({ id: 'no-date', createdAt: null }),
    makeProject({ id: 'invalid-date', createdAt: 'not-a-date' })
  ])
  assert.equal(analytics.monthProjectCount, 0)
  assert.equal(analytics.missingDateCount, 2)
})
