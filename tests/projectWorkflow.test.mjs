import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ROLES,
  FINAL_APPROVAL_STATUSES,
  CLOSURE_STATUSES,
  FINANCIAL_STATUSES,
  DUE_DATE_CLASSIFICATIONS,
  computeProjectFinancials,
  buildDirectorDashboardData,
  filterDirectorRecords,
  buildPaymentReminderMessage,
  sanitizeProjectForClient
} from '../lib/projectWorkflowEngine.js'
import {
  executeWorkflowAction,
  resolveActorFromToken
} from '../lib/projectWorkflowHandlers.js'

/**
 * In-memory atomic repository simulating Firestore transactions for backend handler tests.
 */
function createInMemoryRepo(seed = {}) {
  const store = {
    projects: new Map(),
    payments: new Map(),
    audit_logs: new Map(),
    payment_reminders: new Map(),
    director_notifications: new Map(),
    staff_users: new Map()
  }

  for (const [col, items] of Object.entries(seed)) {
    if (!store[col]) store[col] = new Map()
    for (const item of items) {
      store[col].set(item.id, structuredClone(item))
    }
  }

  let seq = 1
  const nextId = (prefix) => `${prefix}_${seq++}`

  const getDoc = async (col, id) => {
    const item = store[col]?.get(id)
    return item ? structuredClone(item) : null
  }

  const listCollection = async (col) => {
    return Array.from((store[col] || new Map()).values()).map((v) => structuredClone(v))
  }

  const queryByField = async (col, field, value) => {
    const all = await listCollection(col)
    return all.filter((item) => item[field] === value)
  }

  const runTransaction = async (fn) => {
    // Snapshot store for atomic rollback on error
    const snapshot = {}
    for (const [k, map] of Object.entries(store)) {
      snapshot[k] = new Map(Array.from(map.entries()).map(([id, doc]) => [id, structuredClone(doc)]))
    }

    const stagedOps = []
    const tx = {
      getDoc: async (col, id) => getDoc(col, id),
      queryByField: async (col, field, value) => queryByField(col, field, value),
      createDoc: (col, id, data) => {
        const docId = id || nextId(col.slice(0, 4))
        stagedOps.push(() => {
          if (!store[col]) store[col] = new Map()
          store[col].set(docId, { id: docId, ...structuredClone(data) })
        })
        return docId
      },
      setDoc: (col, id, data) => {
        stagedOps.push(() => {
          if (!store[col]) store[col] = new Map()
          store[col].set(id, { id, ...structuredClone(data) })
        })
      },
      updateFields: (col, id, partial) => {
        stagedOps.push(() => {
          const cur = store[col]?.get(id)
          if (!cur) throw new Error(`Missing doc ${col}/${id}`)
          store[col].set(id, { ...cur, ...structuredClone(partial) })
        })
      },
      deleteDoc: (col, id) => {
        stagedOps.push(() => {
          store[col]?.delete(id)
        })
      }
    }

    try {
      const res = await fn(tx)
      for (const op of stagedOps) op()
      return res
    } catch (err) {
      for (const [k, map] of Object.entries(snapshot)) {
        store[k] = map
      }
      throw err
    }
  }

  return { store, getDoc, listCollection, queryByField, runTransaction }
}

const DIRECTOR_ACTOR = { uid: 'dir-1', email: 'director@demargointerior.com', name: 'Jeffery Appenteng', role: ROLES.DIRECTOR }
const ADMIN_ACTOR = { uid: 'adm-1', email: 'admin@demargointerior.com', name: 'Staff Admin', role: ROLES.ADMIN }
const STAFF_ACTOR = { uid: 'stf-1', email: 'ops@demargointerior.com', name: 'Site Lead', role: ROLES.STAFF }

test('Authorization: rejects anonymous tokens and non-director elevation attempts', async () => {
  const repo = createInMemoryRepo({
    staff_users: [
      { id: 'adm-1', email: 'admin@demargointerior.com', role: 'admin', active: true }
    ]
  })

  await assert.rejects(
    () => resolveActorFromToken({ sub: 'anon-1', firebase: { sign_in_provider: 'anonymous' } }, repo, {}),
    /Anonymous sessions cannot access/
  )

  const resolvedAdmin = await resolveActorFromToken(
    { sub: 'adm-1', email: 'admin@demargointerior.com', firebase: { sign_in_provider: 'password' } },
    repo,
    { DIRECTOR_EMAIL: 'director@demargointerior.com' }
  )
  assert.equal(resolvedAdmin.role, ROLES.ADMIN)

  const resolvedDirector = await resolveActorFromToken(
    { sub: 'dir-1', email: 'director@demargointerior.com', firebase: { sign_in_provider: 'password' } },
    repo,
    { DIRECTOR_EMAIL: 'director@demargointerior.com' }
  )
  assert.equal(resolvedDirector.role, ROLES.DIRECTOR)
})

test('Staff account creation: only the Director can assign staff/admin roles and records the creator', async () => {
  const repo = createInMemoryRepo()
  let createdUser
  const authAdmin = {
    createUser: async (user) => {
      createdUser = user
      return { uid: 'new-staff-1', email: user.email }
    },
    deleteUser: async () => {}
  }

  await assert.rejects(
    () => executeWorkflowAction({
      action: 'create_staff_account',
      body: { name: 'New Staff', email: 'new@example.com', role: ROLES.STAFF },
      actor: ADMIN_ACTOR,
      repo,
      authAdmin
    }),
    /not authorized to create staff accounts/i
  )

  const result = await executeWorkflowAction({
    action: 'create_staff_account',
    body: { name: 'New Staff', email: 'NEW@example.com', role: ROLES.STAFF },
    actor: DIRECTOR_ACTOR,
    repo,
    authAdmin
  })

  assert.equal(result.user.uid, 'new-staff-1')
  assert.equal(result.user.email, 'new@example.com')
  assert.equal(result.user.displayName, 'New Staff')
  assert.equal(result.user.role, ROLES.STAFF)
  assert.equal(result.user.createdBy.email, DIRECTOR_ACTOR.email)
  assert.equal(createdUser.displayName, 'New Staff')
  assert.equal(createdUser.password.length >= 32, true)
  assert.equal('password' in result.user, false)
  assert.equal((await repo.getDoc('staff_users', 'new-staff-1')).active, true)

  let rolledBackUid = null
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'create_staff_account',
      body: { name: 'Another Staff', email: 'another@example.com', role: ROLES.ADMIN },
      actor: DIRECTOR_ACTOR,
      repo: { runTransaction: async () => { throw new Error('Firestore unavailable') } },
      authAdmin: {
        createUser: async () => ({ uid: 'orphan-candidate' }),
        deleteUser: async (uid) => { rolledBackUid = uid }
      }
    }),
    /Firestore unavailable/
  )
  assert.equal(rolledBackUid, 'orphan-candidate')
})

test('Scenario A: Installation ongoing with outstanding balance stays INSTALLATION and blocks approval', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-a',
        clientName: 'Kwame Asante',
        clientPhone: '0503334444',
        projectTitle: 'Apartment Blackout Blinds',
        status: 'installation',
        estimateApproved: true,
        totalAmount: 15000,
        amountPaid: 9000,
        balance: 6000,
        installationCompleted: false,
        updatedAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-a1', projectId: 'proj-a', amount: 9000, status: 'success', paymentMethod: 'mobile_money' }
    ]
  })

  const dash = await executeWorkflowAction({ action: 'director_dashboard', actor: DIRECTOR_ACTOR, repo })
  const rec = dash.records.find((r) => r.id === 'proj-a')
  assert.equal(rec.status, 'installation')
  assert.equal(rec.eligibility.eligible, false)
  assert.equal(rec.financials.outstandingBalance, 6000)

  const clientView = sanitizeProjectForClient(rec)
  assert.equal(clientView.status, 'installation')
})

test('Scenario B: Installation finished with outstanding balance stays INSTALLATION, queues outstanding & allows reminder', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-b',
        clientName: 'Ama Serwaa',
        clientPhone: '0247654321',
        clientEmail: 'ama@example.com',
        projectTitle: 'Living Room Drapery',
        status: 'installation',
        estimateApproved: true,
        totalAmount: 10000,
        amountPaid: 6000,
        balance: 4000,
        installationCompleted: false,
        updatedAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-b1', projectId: 'proj-b', amount: 6000, status: 'success', paymentMethod: 'bank_transfer' }
    ]
  })

  const res = await executeWorkflowAction({
    action: 'confirm_installation',
    body: { projectId: 'proj-b', remarks: 'Mounted all living room tracks' },
    actor: STAFF_ACTOR,
    repo
  })

  assert.equal(res.project.status, 'installation')
  assert.equal(res.project.installationCompleted, true)
  assert.equal(res.financials.financialStatus, FINANCIAL_STATUSES.PAYMENT_OUTSTANDING)
  assert.equal(res.eligibility.readyForDirector, false)

  // Should appear in Director outstanding queue
  const dash = await executeWorkflowAction({ action: 'director_dashboard', actor: DIRECTOR_ACTOR, repo })
  assert.equal(dash.summary.finishedOutstandingCount, 1)
  assert.equal(dash.notifications.some((n) => n.eventType === 'finished_outstanding' && n.projectId === 'proj-b'), true)

  // Reminder allowed with honest intent tracking
  const msg = buildPaymentReminderMessage(res.project, res.financials)
  assert.match(msg, /physical installation work on your project has been completed/i)
  const remRes = await executeWorkflowAction({
    action: 'send_payment_reminder',
    body: { projectId: 'proj-b', channel: 'whatsapp', message: msg },
    actor: ADMIN_ACTOR,
    repo
  })
  assert.equal(remRes.deliveryStatus, 'opened_whatsapp_intent')

  // Duplicate reminder within 24h blocked unless confirmResend is true
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'send_payment_reminder',
      body: { projectId: 'proj-b', channel: 'whatsapp', message: msg },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 409
  )
})

test('Scenario C: Fully paid but installation unfinished cannot complete & reminder disabled for 0 balance', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-c',
        clientName: 'Yaw Boateng',
        clientPhone: '0559876543',
        projectTitle: 'Boardroom Blinds',
        status: 'installation',
        estimateApproved: true,
        totalAmount: 12000,
        amountPaid: 12000,
        balance: 0,
        installationCompleted: false,
        updatedAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-c1', projectId: 'proj-c', amount: 12000, status: 'success', paymentMethod: 'paystack' }
    ]
  })

  const dash = await executeWorkflowAction({ action: 'director_dashboard', actor: DIRECTOR_ACTOR, repo })
  const rec = dash.records.find((r) => r.id === 'proj-c')
  assert.equal(rec.financials.financialStatus, FINANCIAL_STATUSES.FULLY_PAID)
  assert.equal(rec.status, 'installation')
  assert.equal(rec.eligibility.eligible, false)
  assert.equal(dash.summary.fullyPaidInProgressCount, 1)

  await assert.rejects(
    () => executeWorkflowAction({
      action: 'director_approve_completion',
      body: { projectId: 'proj-c', confirmedCheckbox: true },
      actor: DIRECTOR_ACTOR,
      repo
    }),
    /Physical installation has not been confirmed as finished/
  )

  await assert.rejects(
    () => executeWorkflowAction({
      action: 'send_payment_reminder',
      body: { projectId: 'proj-c', channel: 'whatsapp', message: 'Reminder' },
      actor: ADMIN_ACTOR,
      repo
    }),
    /no outstanding balance/i
  )
})

test('Scenario D & E & H: Final payment after installation queues AWAITING DIRECTOR APPROVAL, keeps INSTALLATION until Director approves', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-de',
        clientName: 'Abena Osei',
        clientPhone: '0201112222',
        projectTitle: 'Villa Velvet Drapery',
        status: 'installation',
        estimateApproved: true,
        totalAmount: 20000,
        amountPaid: 12000,
        balance: 8000,
        installationCompleted: true,
        installationCompletedAt: '2026-12-02T14:00:00.000Z',
        installationConfirmedBy: { uid: 'stf-1', name: 'Site Lead', role: 'staff' },
        updatedAt: '2026-12-02T14:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-de1', projectId: 'proj-de', amount: 12000, status: 'success', paymentMethod: 'bank_transfer' }
    ]
  })

  // Scenario H: Record final balance of 8000
  const payRes = await executeWorkflowAction({
    action: 'record_payment',
    body: {
      projectId: 'proj-de',
      payment: { amount: 8000, paymentMethod: 'mobile_money', reference: 'MOMO-FINAL-99' }
    },
    actor: ADMIN_ACTOR,
    repo
  })

  // Official status MUST stay 'installation' even with balance === 0 and installationCompleted === true
  assert.equal(payRes.project.balance, 0)
  assert.equal(payRes.project.status, 'installation')
  assert.equal(payRes.project.finalApprovalStatus, FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL)
  assert.equal(payRes.eligibility.readyForDirector, true)

  // Client tracker still sees 'installation' and zero confidential Director fields
  const storedBeforeApproval = await repo.getDoc('projects', 'proj-de')
  const clientBeforeApproval = sanitizeProjectForClient(storedBeforeApproval)
  assert.equal(clientBeforeApproval.status, 'installation')
  assert.equal('installationConfirmedBy' in clientBeforeApproval, false)

  // Scenario E: Director approves completion
  const approveRes = await executeWorkflowAction({
    action: 'director_approve_completion',
    body: {
      projectId: 'proj-de',
      confirmedCheckbox: true,
      remarks: 'Verified MoMo settlement and site photos.',
      expectedUpdatedAt: storedBeforeApproval.updatedAt,
      expectedBalance: 0,
      expectedAmountPaid: 20000
    },
    actor: DIRECTOR_ACTOR,
    repo
  })

  assert.equal(approveRes.project.status, 'completed')
  assert.equal(approveRes.project.finalApprovalStatus, FINAL_APPROVAL_STATUSES.APPROVED)
  assert.equal(approveRes.project.closureStatus, CLOSURE_STATUSES.CLOSED)
  assert.equal(approveRes.project.projectLocked, true)
  assert.equal(approveRes.project.approvedBy.uid, 'dir-1')

  // Client tracker now reflects 'completed' without internal remarks
  const clientAfterApproval = sanitizeProjectForClient(approveRes.project)
  assert.equal(clientAfterApproval.status, 'completed')
  assert.equal('directorRemarks' in clientAfterApproval, false)

  // Audit log created
  const logs = await repo.listCollection('audit_logs')
  assert.equal(logs.some((l) => l.action === 'director_final_approval' && l.projectId === 'proj-de'), true)
})

test('Scenario F: Ordinary staff/admin cannot complete via update_project, director_approve_completion, or locked project edits', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-f',
        clientName: 'Kofi Mensah',
        projectTitle: 'Penthouse Curtains',
        status: 'installation',
        estimateApproved: true,
        totalAmount: 10000,
        amountPaid: 10000,
        balance: 0,
        installationCompleted: true,
        updatedAt: '2026-12-03T09:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-f1', projectId: 'proj-f', amount: 10000, status: 'success' }
    ]
  })

  // Direct status update to 'completed' rejected even for Director through normal edit
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'update_project',
      body: { projectId: 'proj-f', updates: { status: 'completed' } },
      actor: ADMIN_ACTOR,
      repo
    }),
    /Project completion requires confirmed installation/
  )

  await assert.rejects(
    () => executeWorkflowAction({
      action: 'update_project',
      body: { projectId: 'proj-f', updates: { status: 'completed' } },
      actor: DIRECTOR_ACTOR,
      repo
    }),
    /Project completion requires confirmed installation/
  )

  // Non-Director calling director_approve_completion is rejected
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'director_approve_completion',
      body: { projectId: 'proj-f', confirmedCheckbox: true },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 403
  )

  // Direct injection of protected approval fields rejected
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'update_project',
      body: { projectId: 'proj-f', updates: { finalApprovalStatus: 'approved', projectLocked: true } },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 403
  )
})

test('Scenario G: Legacy completed projects with unpaid balance & zero balance require authorized Director review', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'leg-unpaid',
        clientName: 'Legacy Client 1',
        projectTitle: 'Old Unpaid Job',
        status: 'completed',
        estimateApproved: true,
        totalAmount: 10000,
        amountPaid: 6000,
        balance: 4000,
        officialCompletionDate: '2026-05-01T10:00:00.000Z',
        updatedAt: '2026-05-01T10:00:00.000Z'
      },
      {
        id: 'leg-paid',
        clientName: 'Legacy Client 2',
        projectTitle: 'Old Paid Job',
        status: 'completed',
        estimateApproved: true,
        totalAmount: 5000,
        amountPaid: 5000,
        balance: 0,
        officialCompletionDate: '2026-06-01T10:00:00.000Z',
        updatedAt: '2026-06-01T10:00:00.000Z'
      }
    ],
    payments: [
      { id: 'lp1', projectId: 'leg-unpaid', amount: 6000, status: 'success' },
      { id: 'lp2', projectId: 'leg-paid', amount: 5000, status: 'success' }
    ]
  })

  const dash = await executeWorkflowAction({ action: 'director_dashboard', actor: DIRECTOR_ACTOR, repo })
  assert.equal(dash.legacyMigrationReview.affectedCount, 2)
  assert.equal(dash.filterCounts.LEGACY_PROJECTS_REQUIRING_REVIEW, 2)

  // Non-Director cannot run legacy review
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'director_legacy_review',
      body: { authorized: true, decisions: [{ projectId: 'leg-unpaid', action: 'return_to_installation' }] },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 403
  )

  // Director returns unpaid legacy project to INSTALLATION while preserving historical completion date
  await executeWorkflowAction({
    action: 'director_legacy_review',
    body: {
      authorized: true,
      decisions: [
        { projectId: 'leg-unpaid', action: 'return_to_installation', remarks: 'Return to installation until GHS 4,000 settled' },
        { projectId: 'leg-paid', action: 'verify_legacy_completion', remarks: 'Historical receipts verified' }
      ]
    },
    actor: DIRECTOR_ACTOR,
    repo
  })

  const updatedUnpaid = await repo.getDoc('projects', 'leg-unpaid')
  assert.equal(updatedUnpaid.status, 'installation')
  assert.equal(updatedUnpaid.historicalCompletionDate, '2026-05-01T10:00:00.000Z')
  assert.equal(updatedUnpaid.installationCompleted, true)

  const updatedPaid = await repo.getDoc('projects', 'leg-paid')
  assert.equal(updatedPaid.status, 'completed')
  assert.equal(updatedPaid.finalApprovalStatus, FINAL_APPROVAL_STATUSES.APPROVED)
  assert.equal(updatedPaid.projectLocked, true)
})

test('Scenario I: Concurrent payment/balance change during Director approval modal is rejected safely', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-i',
        clientName: 'Concurrent Test',
        projectTitle: 'Dining Drapery',
        status: 'installation',
        estimateApproved: true,
        totalAmount: 10000,
        amountPaid: 10000,
        balance: 0,
        installationCompleted: true,
        updatedAt: '2026-12-04T10:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-i1', projectId: 'proj-i', amount: 10000, status: 'success' }
    ]
  })

  // Director opened modal when expectedBalance was 0 and updatedAt was '2026-12-04T10:00:00.000Z'
  // Meanwhile a payment is deleted/reversed before Director confirms
  await executeWorkflowAction({
    action: 'delete_payment',
    body: { projectId: 'proj-i', paymentId: 'pay-i1' },
    actor: ADMIN_ACTOR,
    repo
  })

  await assert.rejects(
    () => executeWorkflowAction({
      action: 'director_approve_completion',
      body: {
        projectId: 'proj-i',
        confirmedCheckbox: true,
        expectedUpdatedAt: '2026-12-04T10:00:00.000Z',
        expectedBalance: 0,
        expectedAmountPaid: 10000
      },
      actor: DIRECTOR_ACTOR,
      repo
    }),
    (err) => err.statusCode === 409
  )

  const afterFail = await repo.getDoc('projects', 'proj-i')
  assert.equal(afterFail.status, 'installation')
})

test('Scenario J: Completed project is protected; Director REOPEN PROJECT preserves approval history & returns to INSTALLATION', async () => {
  const repo = createInMemoryRepo({
    projects: [
      {
        id: 'proj-j',
        clientName: 'Completed Client',
        projectTitle: 'Master Suite',
        status: 'completed',
        estimateApproved: true,
        totalAmount: 15000,
        amountPaid: 15000,
        balance: 0,
        installationCompleted: true,
        finalApprovalStatus: FINAL_APPROVAL_STATUSES.APPROVED,
        closureStatus: CLOSURE_STATUSES.CLOSED,
        projectLocked: true,
        approvedBy: { uid: 'dir-1', email: 'director@demargointerior.com', name: 'Director' },
        approvedAt: '2026-12-05T12:00:00.000Z',
        officialCompletionDate: '2026-12-05T12:00:00.000Z',
        directorRemarks: 'Initial approval',
        approvalHistory: [
          {
            approvedBy: { uid: 'dir-1', email: 'director@demargointerior.com', name: 'Director' },
            approvedAt: '2026-12-05T12:00:00.000Z',
            officialCompletionDate: '2026-12-05T12:00:00.000Z',
            directorRemarks: 'Initial approval'
          }
        ],
        updatedAt: '2026-12-05T12:00:00.000Z'
      }
    ],
    payments: [
      { id: 'pay-j1', projectId: 'proj-j', amount: 15000, status: 'success' }
    ]
  })

  // Ordinary staff cannot modify locked project or log payments
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'update_project',
      body: { projectId: 'proj-j', updates: { totalAmount: 12000 } },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 403
  )

  await assert.rejects(
    () => executeWorkflowAction({
      action: 'delete_payment',
      body: { projectId: 'proj-j', paymentId: 'pay-j1' },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 403
  )

  // Non-director cannot reopen
  await assert.rejects(
    () => executeWorkflowAction({
      action: 'director_reopen_project',
      body: { projectId: 'proj-j', reason: 'Cheque bounced', confirmed: true },
      actor: ADMIN_ACTOR,
      repo
    }),
    (err) => err.statusCode === 403
  )

  // Director reopens with mandatory reason
  const reopenRes = await executeWorkflowAction({
    action: 'director_reopen_project',
    body: { projectId: 'proj-j', reason: 'Bank cheque reversed; requires follow-up payment', confirmed: true },
    actor: DIRECTOR_ACTOR,
    repo
  })

  assert.equal(reopenRes.project.status, 'installation')
  assert.equal(reopenRes.project.finalApprovalStatus, FINAL_APPROVAL_STATUSES.REOPENED)
  assert.equal(reopenRes.project.closureStatus, CLOSURE_STATUSES.OPEN)
  assert.equal(reopenRes.project.projectLocked, false)
  assert.equal(reopenRes.project.approvalHistory.length, 1)
  assert.equal(reopenRes.project.approvalHistory[0].invalidationReason, 'Bank cheque reversed; requires follow-up payment')

  // Client tracker reflects reopened stage (INSTALLATION)
  assert.equal(sanitizeProjectForClient(reopenRes.project).status, 'installation')
})

test('Financial engine: due dates, no fabricated overdue without due date, adjustments, refunds, and receivable exclusions', () => {
  const refDate = new Date('2026-12-15T12:00:00Z')

  // No due date -> NEVER overdue
  const noDue = computeProjectFinancials(
    { id: '1', status: 'installation', estimateApproved: true, totalAmount: 5000, amountPaid: 2000 },
    [{ id: 'p1', amount: 2000, status: 'success' }],
    refDate
  )
  assert.equal(noDue.dueClassification, DUE_DATE_CLASSIFICATIONS.NO_DUE_DATE)
  assert.notEqual(noDue.financialStatus, FINANCIAL_STATUSES.PAYMENT_OVERDUE)

  // Explicit past due date -> overdue
  const overdue = computeProjectFinancials(
    { id: '2', status: 'installation', estimateApproved: true, totalAmount: 5000, approvedAdditionalWorks: 1000, approvedDiscounts: 500, paymentDueDate: '2026-12-10', amountPaid: 2000 },
    [{ id: 'p2', amount: 2000, status: 'success' }],
    refDate
  )
  assert.equal(overdue.approvedProjectValue, 5500)
  assert.equal(overdue.outstandingBalance, 3500)
  assert.equal(overdue.dueClassification, DUE_DATE_CLASSIFICATIONS.OVERDUE)
  assert.equal(overdue.overdueDays, 5)

  // Declined / uncommitted projects excluded from receivables
  const dash = buildDirectorDashboardData(
    [
      { id: 'declined', status: 'estimate', estimateStatus: 'declined', totalAmount: 9000, amountPaid: 0 },
      { id: 'unapproved', status: 'estimate', estimateApproved: false, totalAmount: 4000, amountPaid: 0 },
      { id: 'active', status: 'installation', estimateApproved: true, totalAmount: 5000, amountPaid: 2000 }
    ],
    [{ id: 'pa', projectId: 'active', amount: 2000, status: 'success' }],
    refDate
  )
  assert.equal(dash.summary.totalOutstandingBalance, 3000)
  assert.equal(filterDirectorRecords(dash.records, 'ALL_OUTSTANDING_BALANCES').length, 1)
})
