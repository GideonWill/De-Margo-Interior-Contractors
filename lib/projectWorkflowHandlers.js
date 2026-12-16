import {
  ROLES,
  PRE_COMPLETION_STAGES,
  FINAL_APPROVAL_STATUSES,
  CLOSURE_STATUSES,
  computeProjectFinancials,
  classifyLegacyProject,
  evaluateCompletionEligibility,
  isProjectCompletionLocked,
  validateProjectMutationGuard,
  buildDirectorDashboardData,
  toPesewas,
  toEpochMs,
  formatGHS
} from './projectWorkflowEngine.js'
import { randomBytes } from 'node:crypto'

const COLLECTIONS = {
  PROJECTS: 'projects',
  PAYMENTS: 'payments',
  AUDIT_LOGS: 'audit_logs',
  PAYMENT_REMINDERS: 'payment_reminders',
  NOTIFICATIONS: 'director_notifications',
  STAFF_USERS: 'staff_users'
}

const VALID_CHANNELS = ['whatsapp', 'email', 'sms', 'copy', 'manual']
const CHANNEL_DELIVERY_STATUS = {
  whatsapp: 'opened_whatsapp_intent',
  email: 'opened_email_client',
  sms: 'logged_sms_intent',
  copy: 'copied_to_clipboard',
  manual: 'logged_manual'
}

function httpError(statusCode, message, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra })
}

export function assertRole(actor, allowedRoles, actionLabel = 'perform this action') {
  if (!actor || !actor.uid) {
    throw httpError(401, 'Authentication required.')
  }
  if (!allowedRoles.includes(actor.role)) {
    throw httpError(403, `Access denied: ${actor.role || 'unassigned'} account is not authorized to ${actionLabel}.`)
  }
}

/**
 * Resolve verified staff/Director role from custom claim, staff_users doc, or server env vars.
 */
export async function resolveActorFromToken(tokenPayload, repo, env = process.env) {
  if (!tokenPayload?.sub) {
    throw httpError(401, 'Invalid user session.')
  }
  const provider = tokenPayload.firebase?.sign_in_provider
  if (provider === 'anonymous') {
    throw httpError(403, 'Anonymous sessions cannot access administrative endpoints. Sign in with your staff or Director email account.')
  }

  const email = String(tokenPayload.email || '').trim().toLowerCase()
  const uid = tokenPayload.sub
  const displayName = tokenPayload.name || email.split('@')[0] || 'Staff User'

  let role = null
  const claimRole = String(tokenPayload.role || '').toLowerCase()
  if ([ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF].includes(claimRole)) {
    role = claimRole
  }

  let staffDoc = null
  if (repo?.getDoc) {
    try {
      staffDoc = await repo.getDoc(COLLECTIONS.STAFF_USERS, uid)
    } catch {
      staffDoc = null
    }
  }

  if (staffDoc && staffDoc.active === false) {
    throw httpError(403, 'This staff account has been deactivated.')
  }
  if (!role && staffDoc && [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF].includes(String(staffDoc.role || '').toLowerCase())) {
    role = String(staffDoc.role).toLowerCase()
  }

  const directorEmails = String(env.DIRECTOR_EMAIL || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  const adminEmails = String(env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)

  if (email && directorEmails.includes(email)) {
    role = ROLES.DIRECTOR
  } else if (!role && email && adminEmails.includes(email)) {
    role = ROLES.ADMIN
  }

  if (!role) {
    throw httpError(
      403,
      'Your account does not have an assigned Demargo Admin or Director role. Contact the system administrator to assign your role in staff_users or environment configuration.'
    )
  }

  return {
    uid,
    email,
    name: staffDoc?.displayName || displayName,
    role
  }
}

function makeActorSnapshot(actor) {
  return {
    uid: actor.uid,
    email: actor.email || '',
    name: actor.name || '',
    role: actor.role
  }
}

function appendAudit(tx, {
  projectId,
  projectTitle = '',
  actor,
  action,
  previousStatus = null,
  newStatus = null,
  previousFinancialStatus = null,
  newFinancialStatus = null,
  previousValues = null,
  newValues = null,
  remarks = '',
  nowISO
}) {
  return tx.createDoc(COLLECTIONS.AUDIT_LOGS, null, {
    projectId,
    projectTitle,
    actor: makeActorSnapshot(actor),
    action,
    previousStatus,
    newStatus,
    previousFinancialStatus,
    newFinancialStatus,
    previousValues,
    newValues,
    remarks,
    timestamp: nowISO,
    immutable: true
  })
}

async function ensureDeduplicatedNotification(tx, {
  projectId,
  projectTitle,
  clientName,
  eventType,
  severity = 'amber',
  title,
  message,
  nowISO
}) {
  const eventKey = `${projectId}__${eventType}`
  const existing = await tx.queryByField(COLLECTIONS.NOTIFICATIONS, 'eventKey', eventKey)
  const unresolved = existing.find((n) => !n.resolved)
  if (unresolved) return unresolved.id

  return tx.createDoc(COLLECTIONS.NOTIFICATIONS, null, {
    eventKey,
    projectId,
    projectTitle,
    clientName,
    eventType,
    severity,
    title,
    message,
    resolved: false,
    acknowledged: false,
    createdAt: nowISO
  })
}

async function resolveNotificationsForProject(tx, projectId, eventTypes, nowISO) {
  const existing = await tx.queryByField(COLLECTIONS.NOTIFICATIONS, 'projectId', projectId)
  for (const n of existing) {
    if (!n.resolved && (!eventTypes || eventTypes.includes(n.eventType))) {
      tx.updateFields(COLLECTIONS.NOTIFICATIONS, n.id, {
        resolved: true,
        resolvedAt: nowISO
      })
    }
  }
}

/**
 * Main workflow action dispatcher.
 */
export async function executeWorkflowAction({ action, body = {}, actor, repo, authAdmin = null, now = new Date() }) {
  const nowISO = now instanceof Date ? now.toISOString() : new Date(now).toISOString()

  switch (action) {
    case 'whoami': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'access admin session info')
      return { ok: true, user: makeActorSnapshot(actor) }
    }

    case 'create_staff_account': {
      assertRole(actor, [ROLES.DIRECTOR], 'create staff accounts')
      const accountAdmin = typeof authAdmin === 'function' ? await authAdmin() : authAdmin
      if (!accountAdmin) {
        throw httpError(503, 'Staff account creation is not configured. Configure FIREBASE_SERVICE_ACCOUNT on the server.')
      }

      const name = String(body.name || '').trim()
      const email = String(body.email || '').trim().toLowerCase()
      const role = String(body.role || '').trim().toLowerCase()
      if (name.length < 2 || name.length > 100) {
        throw httpError(400, 'Enter a name between 2 and 100 characters.')
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        throw httpError(400, 'Enter a valid email address.')
      }
      if (![ROLES.ADMIN, ROLES.STAFF].includes(role)) {
        throw httpError(400, 'New accounts can only be assigned the Admin or Staff role.')
      }

      let firebaseUser
      try {
        firebaseUser = await accountAdmin.createUser({
          email,
          displayName: name,
          password: randomBytes(32).toString('base64url'),
          emailVerified: false,
          disabled: false
        })
      } catch (err) {
        if (err.code === 'auth/email-already-exists') {
          throw httpError(409, 'An account already exists for this email address.')
        }
        throw err
      }

      const profile = {
        uid: firebaseUser.uid,
        email,
        displayName: name,
        role,
        active: true,
        createdAt: nowISO,
        createdBy: makeActorSnapshot(actor),
        updatedAt: nowISO
      }

      try {
        await repo.runTransaction(async (tx) => {
          tx.setDoc(COLLECTIONS.STAFF_USERS, firebaseUser.uid, profile)
        })
      } catch (err) {
        await accountAdmin.deleteUser(firebaseUser.uid)
        throw err
      }

      return { ok: true, user: profile }
    }

    case 'director_dashboard': {
      assertRole(actor, [ROLES.DIRECTOR], 'access the Director Project Payments & Final Approvals dashboard')
      const [projects, payments, notifications, reminders, auditLogs] = await Promise.all([
        repo.listCollection(COLLECTIONS.PROJECTS),
        repo.listCollection(COLLECTIONS.PAYMENTS),
        repo.listCollection(COLLECTIONS.NOTIFICATIONS).catch(() => []),
        repo.listCollection(COLLECTIONS.PAYMENT_REMINDERS).catch(() => []),
        repo.listCollection(COLLECTIONS.AUDIT_LOGS).catch(() => [])
      ])

      const dashboard = buildDirectorDashboardData(projects, payments, now)
      const legacyItems = dashboard.records
        .filter((r) => r.legacy?.isLegacy)
        .map((r) => ({
          projectId: r.id,
          clientName: r.clientName,
          projectTitle: r.projectTitle,
          currentStatus: r.status,
          outstandingBalance: r.financials.outstandingBalance,
          amountPaid: r.financials.totalAmountReceived,
          approvedProjectValue: r.financials.approvedProjectValue,
          historicalCompletionDate: r.officialCompletionDate || r.historicalCompletionDate || r.updatedAt || null,
          legacy: r.legacy
        }))

      const sortedNotifications = [...notifications]
        .filter((n) => !n.resolved)
        .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))

      const sortedAuditLogs = [...auditLogs].sort(
        (a, b) => toEpochMs(b.timestamp) - toEpochMs(a.timestamp)
      )

      const sortedReminders = [...reminders].sort(
        (a, b) => toEpochMs(b.sentAt) - toEpochMs(a.sentAt)
      )

      return {
        ok: true,
        ...dashboard,
        notifications: sortedNotifications,
        reminders: sortedReminders,
        auditLogs: sortedAuditLogs.slice(0, 250),
        legacyMigrationReview: {
          affectedCount: legacyItems.length,
          items: legacyItems
        }
      }
    }

    case 'confirm_installation': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'confirm installation completion')
      const { projectId, remarks = '', evidenceUrls = [] } = body
      if (!projectId) throw httpError(400, 'projectId is required.')

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')
        if (isProjectCompletionLocked(existing)) {
          throw httpError(403, 'Project is already officially completed and locked.')
        }
        if (!['installation', 'correction'].includes(existing.status)) {
          throw httpError(
            400,
            `Physical installation can only be confirmed when the project is at the INSTALLATION stage (current stage: ${existing.status}).`
          )
        }
        if (existing.installationCompleted === true) {
          throw httpError(409, 'Physical installation has already been confirmed as finished for this project.')
        }

        const projectPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const prevFin = computeProjectFinancials(existing, projectPayments, now)

        const updatedSnapshot = {
          ...existing,
          status: 'installation',
          installationCompleted: true,
          installationCompletedAt: nowISO,
          installationConfirmedBy: makeActorSnapshot(actor),
          installationCompletionRemarks: String(remarks || '').trim(),
          installationEvidenceUrls: Array.isArray(evidenceUrls) ? evidenceUrls : [],
          updatedAt: nowISO
        }

        const nextFin = computeProjectFinancials(updatedSnapshot, projectPayments, now)
        const eligibility = evaluateCompletionEligibility(updatedSnapshot, nextFin)

        const fieldsToSave = {
          status: 'installation',
          installationCompleted: true,
          installationCompletedAt: nowISO,
          installationConfirmedBy: makeActorSnapshot(actor),
          installationCompletionRemarks: String(remarks || '').trim(),
          installationEvidenceUrls: Array.isArray(evidenceUrls) ? evidenceUrls : [],
          finalApprovalStatus: eligibility.approvalStatus,
          closureStatus: CLOSURE_STATUSES.OPEN,
          amountPaid: nextFin.totalAmountReceived,
          balance: nextFin.outstandingBalance,
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, fieldsToSave)

        if (eligibility.readyForDirector) {
          await ensureDeduplicatedNotification(tx, {
            projectId,
            projectTitle: existing.projectTitle,
            clientName: existing.clientName,
            eventType: 'awaiting_approval',
            severity: 'amber',
            title: 'Project Ready for Director Final Approval',
            message: `${existing.clientName} — ${existing.projectTitle} has finished installation with zero balance and is awaiting Director approval.`,
            nowISO
          })
        } else if (nextFin.outstandingBalance > 0) {
          await ensureDeduplicatedNotification(tx, {
            projectId,
            projectTitle: existing.projectTitle,
            clientName: existing.clientName,
            eventType: 'finished_outstanding',
            severity: 'red',
            title: 'Installation Finished — Payment Outstanding',
            message: `${existing.clientName} — ${existing.projectTitle} finished installation with ${formatGHS(nextFin.outstandingBalance)} remaining.`,
            nowISO
          })
        }

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: 'installation_confirmed',
          previousStatus: existing.status,
          newStatus: 'installation',
          previousFinancialStatus: prevFin.financialStatus,
          newFinancialStatus: nextFin.financialStatus,
          previousValues: { installationCompleted: Boolean(existing.installationCompleted) },
          newValues: { installationCompleted: true, installationCompletedAt: nowISO },
          remarks: String(remarks || '').trim(),
          nowISO
        })

        return {
          ok: true,
          project: { ...existing, ...fieldsToSave },
          financials: nextFin,
          eligibility
        }
      })
    }

    case 'update_project': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'update project records')
      const { projectId, updates = {} } = body
      if (!projectId) throw httpError(400, 'projectId is required.')

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')

        const guard = validateProjectMutationGuard(existing, updates, actor)
        if (!guard.allowed) {
          if (updates.status === 'completed') {
            appendAudit(tx, {
              projectId,
              projectTitle: existing.projectTitle,
              actor,
              action: 'unauthorized_completion_blocked',
              previousStatus: existing.status,
              newStatus: existing.status,
              remarks: guard.reason,
              nowISO
            })
          }
          throw httpError(403, guard.reason)
        }

        const projectPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const prevFin = computeProjectFinancials(existing, projectPayments, now)

        const candidate = { ...existing, ...updates }
        const nextFin = computeProjectFinancials(candidate, projectPayments, now)
        const eligibility = evaluateCompletionEligibility(candidate, nextFin)

        const finalUpdates = {
          ...updates,
          amountPaid: nextFin.totalAmountReceived,
          balance: nextFin.outstandingBalance,
          finalApprovalStatus: eligibility.approvalStatus,
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, finalUpdates)

        if (eligibility.readyForDirector) {
          await ensureDeduplicatedNotification(tx, {
            projectId,
            projectTitle: candidate.projectTitle,
            clientName: candidate.clientName,
            eventType: 'awaiting_approval',
            severity: 'amber',
            title: 'Project Ready for Director Final Approval',
            message: `${candidate.clientName} — ${candidate.projectTitle} is fully paid with confirmed installation and awaits Director approval.`,
            nowISO
          })
        }

        if (
          updates.status !== existing.status ||
          'totalAmount' in updates ||
          'approvedAdditionalWorks' in updates ||
          'approvedDiscounts' in updates ||
          'paymentDueDate' in updates
        ) {
          appendAudit(tx, {
            projectId,
            projectTitle: candidate.projectTitle,
            actor,
            action: 'project_updated',
            previousStatus: existing.status,
            newStatus: finalUpdates.status || existing.status,
            previousFinancialStatus: prevFin.financialStatus,
            newFinancialStatus: nextFin.financialStatus,
            previousValues: {
              totalAmount: existing.totalAmount,
              approvedAdditionalWorks: existing.approvedAdditionalWorks || 0,
              approvedDiscounts: existing.approvedDiscounts || 0,
              paymentDueDate: existing.paymentDueDate || null
            },
            newValues: {
              totalAmount: candidate.totalAmount,
              approvedAdditionalWorks: candidate.approvedAdditionalWorks || 0,
              approvedDiscounts: candidate.approvedDiscounts || 0,
              paymentDueDate: candidate.paymentDueDate || null
            },
            remarks: updates.adjustmentRemarks || '',
            nowISO
          })
        }

        return {
          ok: true,
          project: { ...existing, ...finalUpdates },
          financials: nextFin,
          eligibility
        }
      })
    }

    case 'record_payment': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'record payments')
      const { projectId, payment = {} } = body
      if (!projectId) throw httpError(400, 'projectId is required.')

      const amount = Number(payment.amount)
      if (!Number.isFinite(amount) || amount <= 0) {
        throw httpError(400, 'Payment amount must be greater than zero.')
      }

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')
        if (isProjectCompletionLocked(existing)) {
          throw httpError(403, 'Cannot record or modify payments on an officially COMPLETED and locked project. The Director must reopen the project first.')
        }

        const existingPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const prevFin = computeProjectFinancials(existing, existingPayments, now)

        const newPaymentDoc = {
          projectId,
          amount,
          reference: String(payment.reference || '').trim(),
          receiptUrl: payment.receiptUrl || '',
          status: payment.status || 'success',
          type: payment.type || 'payment',
          paymentMethod: payment.paymentMethod || 'cash',
          clientEmail: existing.clientEmail || payment.clientEmail || 'no-email@demargo.com',
          clientName: existing.clientName || payment.clientName || '',
          transactionId: payment.transactionId || `TXN_${Date.now()}`,
          recordedBy: makeActorSnapshot(actor),
          remarks: String(payment.remarks || '').trim(),
          paidAt: payment.paidAt || nowISO,
          createdAt: nowISO
        }

        const paymentId = tx.createDoc(COLLECTIONS.PAYMENTS, null, newPaymentDoc)
        const updatedPayments = [...existingPayments, { id: paymentId, ...newPaymentDoc }]
        const nextFin = computeProjectFinancials(existing, updatedPayments, now)
        const synchronizedProject = {
          ...existing,
          amountPaid: nextFin.totalAmountReceived,
          balance: nextFin.outstandingBalance
        }
        const synchronizedFin = computeProjectFinancials(synchronizedProject, updatedPayments, now)

        // CRITICAL: Never automatically transition to 'completed' on full payment!
        const nextStatus = existing.status
        const eligibility = evaluateCompletionEligibility(
          { ...synchronizedProject, status: nextStatus },
          synchronizedFin
        )

        const projectUpdates = {
          amountPaid: synchronizedFin.totalAmountReceived,
          balance: synchronizedFin.outstandingBalance,
          status: nextStatus,
          finalApprovalStatus: eligibility.approvalStatus,
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, projectUpdates)

        if (eligibility.readyForDirector) {
          await resolveNotificationsForProject(tx, projectId, ['finished_outstanding', 'overdue'], nowISO)
          await ensureDeduplicatedNotification(tx, {
            projectId,
            projectTitle: existing.projectTitle,
            clientName: existing.clientName,
            eventType: 'awaiting_approval',
            severity: 'amber',
            title: 'Full Payment Received — Ready for Director Approval',
            message: `${existing.clientName} — ${existing.projectTitle} has zero balance and finished installation. Awaiting Director approval.`,
            nowISO
          })
        } else if (synchronizedFin.hasDiscrepancy) {
          await ensureDeduplicatedNotification(tx, {
            projectId,
            projectTitle: existing.projectTitle,
            clientName: existing.clientName,
            eventType: 'financial_discrepancy',
            severity: 'red',
            title: 'Financial Discrepancy Detected',
            message: synchronizedFin.discrepancyReasons[0] || 'Payment discrepancy requires Director review.',
            nowISO
          })
        }

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: newPaymentDoc.type === 'refund' || newPaymentDoc.type === 'reversal' ? 'payment_refund_or_reversal' : 'payment_recorded',
          previousStatus: existing.status,
          newStatus: nextStatus,
          previousFinancialStatus: prevFin.financialStatus,
          newFinancialStatus: synchronizedFin.financialStatus,
          previousValues: { amountPaid: prevFin.totalAmountReceived, balance: prevFin.outstandingBalance },
          newValues: { amountPaid: synchronizedFin.totalAmountReceived, balance: synchronizedFin.outstandingBalance, paymentId, paymentAmount: amount },
          remarks: newPaymentDoc.remarks || `${newPaymentDoc.paymentMethod} (${newPaymentDoc.reference})`,
          nowISO
        })

        return {
          ok: true,
          paymentId,
          project: { ...existing, ...projectUpdates },
          financials: nextFin,
          eligibility
        }
      })
    }

    case 'approve_payment': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'verify pending client payments')
      const { projectId, paymentId } = body
      if (!projectId || !paymentId) throw httpError(400, 'projectId and paymentId are required.')

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')
        if (isProjectCompletionLocked(existing)) {
          throw httpError(403, 'Cannot verify payments on an officially COMPLETED and locked project.')
        }

        const paymentDoc = await tx.getDoc(COLLECTIONS.PAYMENTS, paymentId)
        if (!paymentDoc || paymentDoc.projectId !== projectId) {
          throw httpError(404, 'Payment record not found for this project.')
        }
        if (paymentDoc.status === 'success') {
          throw httpError(409, 'This payment has already been verified.')
        }

        const existingPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const prevFin = computeProjectFinancials(existing, existingPayments, now)

        tx.updateFields(COLLECTIONS.PAYMENTS, paymentId, {
          status: 'success',
          verifiedBy: makeActorSnapshot(actor),
          verifiedAt: nowISO,
          updatedAt: nowISO
        })

        const updatedPayments = existingPayments.map((p) =>
          p.id === paymentId ? { ...p, status: 'success' } : p
        )
        const nextFin = computeProjectFinancials(existing, updatedPayments, now)
        const synchronizedProject = {
          ...existing,
          amountPaid: nextFin.totalAmountReceived,
          balance: nextFin.outstandingBalance
        }
        const synchronizedFin = computeProjectFinancials(synchronizedProject, updatedPayments, now)
        const eligibility = evaluateCompletionEligibility(synchronizedProject, synchronizedFin)

        const projectUpdates = {
          amountPaid: synchronizedFin.totalAmountReceived,
          balance: synchronizedFin.outstandingBalance,
          status: existing.status, // Never auto-complete!
          finalApprovalStatus: eligibility.approvalStatus,
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, projectUpdates)

        if (eligibility.readyForDirector) {
          await resolveNotificationsForProject(tx, projectId, ['finished_outstanding', 'overdue'], nowISO)
          await ensureDeduplicatedNotification(tx, {
            projectId,
            projectTitle: existing.projectTitle,
            clientName: existing.clientName,
            eventType: 'awaiting_approval',
            severity: 'amber',
            title: 'Payment Verified — Ready for Director Approval',
            message: `${existing.clientName} — ${existing.projectTitle} is fully paid with confirmed installation and awaits Director approval.`,
            nowISO
          })
        }

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: 'payment_approved',
          previousStatus: existing.status,
          newStatus: existing.status,
          previousFinancialStatus: prevFin.financialStatus,
          newFinancialStatus: nextFin.financialStatus,
          previousValues: { amountPaid: prevFin.totalAmountReceived, balance: prevFin.outstandingBalance },
          newValues: { amountPaid: nextFin.totalAmountReceived, balance: nextFin.outstandingBalance, paymentId, paymentAmount: paymentDoc.amount },
          remarks: `Verified client payment ${paymentDoc.reference || paymentId}`,
          nowISO
        })

        return {
          ok: true,
          project: { ...existing, ...projectUpdates },
          financials: nextFin,
          eligibility
        }
      })
    }

    case 'delete_payment': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'delete payment records')
      const { projectId, paymentId } = body
      if (!projectId || !paymentId) throw httpError(400, 'projectId and paymentId are required.')

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')
        if (isProjectCompletionLocked(existing)) {
          throw httpError(403, 'Cannot delete payments from an officially COMPLETED and locked project. The Director must reopen the project first.')
        }

        const paymentDoc = await tx.getDoc(COLLECTIONS.PAYMENTS, paymentId)
        if (!paymentDoc || paymentDoc.projectId !== projectId) {
          throw httpError(404, 'Payment record not found.')
        }

        const existingPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const prevFin = computeProjectFinancials(existing, existingPayments, now)

        tx.deleteDoc(COLLECTIONS.PAYMENTS, paymentId)

        const remainingPayments = existingPayments.filter((p) => p.id !== paymentId)
        const nextFin = computeProjectFinancials(existing, remainingPayments, now)
        const synchronizedProject = {
          ...existing,
          amountPaid: nextFin.totalAmountReceived,
          balance: nextFin.outstandingBalance
        }
        const synchronizedFin = computeProjectFinancials(synchronizedProject, remainingPayments, now)
        const eligibility = evaluateCompletionEligibility(synchronizedProject, synchronizedFin)

        const projectUpdates = {
          amountPaid: synchronizedFin.totalAmountReceived,
          balance: synchronizedFin.outstandingBalance,
          finalApprovalStatus: eligibility.approvalStatus,
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, projectUpdates)
        if (!eligibility.readyForDirector) {
          await resolveNotificationsForProject(tx, projectId, ['awaiting_approval'], nowISO)
        }

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: 'payment_deleted',
          previousStatus: existing.status,
          newStatus: existing.status,
          previousFinancialStatus: prevFin.financialStatus,
          newFinancialStatus: nextFin.financialStatus,
          previousValues: { amountPaid: prevFin.totalAmountReceived, balance: prevFin.outstandingBalance },
          newValues: { amountPaid: nextFin.totalAmountReceived, balance: nextFin.outstandingBalance, deletedPaymentId: paymentId, deletedAmount: paymentDoc.amount },
          remarks: `Deleted payment ${paymentDoc.reference || paymentId}`,
          nowISO
        })

        return {
          ok: true,
          project: { ...existing, ...projectUpdates },
          financials: nextFin,
          eligibility
        }
      })
    }

    case 'send_payment_reminder': {
      assertRole(actor, [ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF], 'send payment reminders')
      const { projectId, channel = 'whatsapp', message = '', confirmResend = false } = body
      if (!projectId) throw httpError(400, 'projectId is required.')
      if (!VALID_CHANNELS.includes(channel)) {
        throw httpError(400, `Unsupported reminder channel: ${channel}.`)
      }
      const trimmedMsg = String(message || '').trim()
      if (!trimmedMsg) {
        throw httpError(400, 'Reminder message cannot be empty.')
      }

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')
        if (existing.status === 'completed' || isProjectCompletionLocked(existing)) {
          throw httpError(400, 'Cannot send an outstanding payment reminder for an officially completed project.')
        }

        const projectPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const fin = computeProjectFinancials(existing, projectPayments, now)
        if (fin.outstandingBalance <= 0) {
          throw httpError(400, 'Client has no outstanding balance. Outstanding payment reminders are disabled for fully paid projects.')
        }

        if (!existing.installationCompleted && /installation work.*(has been|is) completed/i.test(trimmedMsg)) {
          throw httpError(400, 'Reminder text cannot state that installation work is completed while installation is still unfinished.')
        }

        const previousReminders = await tx.queryByField(COLLECTIONS.PAYMENT_REMINDERS, 'projectId', projectId)
        const recentWindowMs = 24 * 60 * 60 * 1000
        const nowMs = toEpochMs(nowISO)
        const recent = previousReminders.find(
          (r) => (nowMs - toEpochMs(r.sentAt)) < recentWindowMs && toPesewas(r.outstandingBalanceAtTime) === toPesewas(fin.outstandingBalance)
        )
        if (recent && !confirmResend) {
          throw httpError(
            409,
            'A payment reminder for this exact outstanding balance was already logged within the last 24 hours. Confirm resend if you intentionally need to send another reminder.'
          )
        }

        const deliveryStatus = CHANNEL_DELIVERY_STATUS[channel] || 'logged_manual'
        const reminderId = tx.createDoc(COLLECTIONS.PAYMENT_REMINDERS, null, {
          projectId,
          projectReference: existing.projectReference || projectId,
          clientName: existing.clientName || '',
          clientPhone: existing.clientPhone || '',
          clientEmail: existing.clientEmail || '',
          outstandingBalanceAtTime: fin.outstandingBalance,
          sentAt: nowISO,
          sentBy: makeActorSnapshot(actor),
          channel,
          deliveryStatus,
          messagePreview: trimmedMsg
        })

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: 'payment_reminder_sent',
          previousStatus: existing.status,
          newStatus: existing.status,
          previousFinancialStatus: fin.financialStatus,
          newFinancialStatus: fin.financialStatus,
          newValues: {
            reminderId,
            channel,
            deliveryStatus,
            outstandingBalanceAtTime: fin.outstandingBalance
          },
          remarks: `Payment reminder (${channel}: ${deliveryStatus})`,
          nowISO
        })

        return {
          ok: true,
          reminderId,
          deliveryStatus,
          outstandingBalanceAtTime: fin.outstandingBalance
        }
      })
    }

    case 'director_approve_completion': {
      if (!actor || actor.role !== ROLES.DIRECTOR) {
        if (body.projectId && actor?.uid) {
          await repo.runTransaction(async (tx) => {
            const existing = await tx.getDoc(COLLECTIONS.PROJECTS, body.projectId)
            appendAudit(tx, {
              projectId: body.projectId,
              projectTitle: existing?.projectTitle || '',
              actor,
              action: 'unauthorized_approval_blocked',
              previousStatus: existing?.status || null,
              newStatus: existing?.status || null,
              remarks: 'Non-Director attempted final payment verification & completion approval.',
              nowISO
            })
          }).catch(() => {})
        }
        throw httpError(403, 'Only the designated company Director may verify final payment and approve official project completion.')
      }

      const {
        projectId,
        remarks = '',
        confirmedCheckbox = false,
        expectedUpdatedAt = null,
        expectedBalance = undefined,
        expectedAmountPaid = undefined
      } = body

      if (!projectId) throw httpError(400, 'projectId is required.')
      if (confirmedCheckbox !== true) {
        throw httpError(400, 'Mandatory Director confirmation checkbox must be checked before approval.')
      }

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')

        if (isProjectCompletionLocked(existing)) {
          throw httpError(409, 'This project has already been approved and officially completed.')
        }

        const projectPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const fin = computeProjectFinancials(existing, projectPayments, now)

        // Optimistic concurrency guard: reject if records changed since Director opened modal
        if (expectedUpdatedAt && existing.updatedAt && String(existing.updatedAt) !== String(expectedUpdatedAt)) {
          throw httpError(
            409,
            'Project records changed since the approval modal was opened. Refresh and verify the latest state before approving.'
          )
        }
        if (expectedBalance !== undefined && toPesewas(expectedBalance) !== toPesewas(fin.outstandingBalance)) {
          throw httpError(
            409,
            'Outstanding balance changed since the approval modal was opened. Refresh and re-verify payment records.'
          )
        }
        if (expectedAmountPaid !== undefined && toPesewas(expectedAmountPaid) !== toPesewas(fin.totalAmountReceived)) {
          throw httpError(
            409,
            'Total amount paid changed since the approval modal was opened. Refresh and re-verify payment records.'
          )
        }

        const eligibility = evaluateCompletionEligibility(existing, fin, actor)
        if (!eligibility.eligible) {
          throw httpError(400, `Cannot complete project: ${eligibility.reasons.join(' ')}`, {
            reasons: eligibility.reasons
          })
        }

        const approvalSnapshot = {
          approvedBy: makeActorSnapshot(actor),
          approvedAt: nowISO,
          officialCompletionDate: nowISO,
          directorRemarks: String(remarks || '').trim(),
          approvedProjectValue: fin.approvedProjectValue,
          totalAmountReceived: fin.totalAmountReceived,
          outstandingBalance: 0
        }

        const updatedFields = {
          status: 'completed',
          finalApprovalStatus: FINAL_APPROVAL_STATUSES.APPROVED,
          closureStatus: CLOSURE_STATUSES.CLOSED,
          projectLocked: true,
          approvedBy: approvalSnapshot.approvedBy,
          approvedAt: nowISO,
          officialCompletionDate: nowISO,
          directorRemarks: approvalSnapshot.directorRemarks,
          amountPaid: fin.totalAmountReceived,
          balance: 0,
          approvalHistory: [...(Array.isArray(existing.approvalHistory) ? existing.approvalHistory : []), approvalSnapshot],
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, updatedFields)
        await resolveNotificationsForProject(
          tx,
          projectId,
          ['awaiting_approval', 'finished_outstanding', 'overdue', 'due_soon', 'project_reopened'],
          nowISO
        )

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: 'director_final_approval',
          previousStatus: existing.status,
          newStatus: 'completed',
          previousFinancialStatus: fin.financialStatus,
          newFinancialStatus: fin.financialStatus,
          previousValues: {
            status: existing.status,
            finalApprovalStatus: existing.finalApprovalStatus || FINAL_APPROVAL_STATUSES.NOT_READY,
            amountPaid: fin.totalAmountReceived,
            balance: fin.outstandingBalance
          },
          newValues: {
            status: 'completed',
            finalApprovalStatus: FINAL_APPROVAL_STATUSES.APPROVED,
            closureStatus: CLOSURE_STATUSES.CLOSED,
            approvedAt: nowISO
          },
          remarks: approvalSnapshot.directorRemarks,
          nowISO
        })

        return {
          ok: true,
          message: "Final payment verified successfully. This project has been officially completed and the client's project tracker has been updated.",
          project: { ...existing, ...updatedFields }
        }
      })
    }

    case 'director_reopen_project': {
      assertRole(actor, [ROLES.DIRECTOR], 'reopen an officially completed project')
      const { projectId, reason = '', confirmed = false, targetStage = 'installation' } = body
      if (!projectId) throw httpError(400, 'projectId is required.')
      const trimmedReason = String(reason || '').trim()
      if (!trimmedReason) throw httpError(400, 'A mandatory reason is required to reopen a completed project.')
      if (confirmed !== true) throw httpError(400, 'Explicit confirmation is required to reopen this project.')

      const allowedStages = PRE_COMPLETION_STAGES.map((s) => s.key)
      if (!allowedStages.includes(targetStage)) {
        throw httpError(400, `Invalid target reopening stage: ${targetStage}.`)
      }

      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
        if (!existing) throw httpError(404, 'Project not found.')
        if (existing.status !== 'completed' && existing.finalApprovalStatus !== FINAL_APPROVAL_STATUSES.APPROVED) {
          throw httpError(400, 'Only completed or approved projects can be reopened.')
        }

        const projectPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
        const fin = computeProjectFinancials(existing, projectPayments, now)

        const history = Array.isArray(existing.approvalHistory) ? [...existing.approvalHistory] : []
        if (existing.approvedAt && existing.approvedBy) {
          const alreadyLogged = history.some((h) => h.approvedAt === existing.approvedAt)
          if (!alreadyLogged) {
            history.push({
              approvedBy: existing.approvedBy,
              approvedAt: existing.approvedAt,
              officialCompletionDate: existing.officialCompletionDate || existing.approvedAt,
              directorRemarks: existing.directorRemarks || ''
            })
          }
        }
        const markedHistory = history.map((h, i) =>
          i === history.length - 1
            ? { ...h, invalidatedAt: nowISO, invalidatedBy: makeActorSnapshot(actor), invalidationReason: trimmedReason }
            : h
        )

        const reopenedFields = {
          status: targetStage,
          finalApprovalStatus: FINAL_APPROVAL_STATUSES.REOPENED,
          closureStatus: CLOSURE_STATUSES.OPEN,
          projectLocked: false,
          approvalHistory: markedHistory,
          reopenedAt: nowISO,
          reopenedBy: makeActorSnapshot(actor),
          reopenReason: trimmedReason,
          amountPaid: fin.totalAmountReceived,
          balance: fin.outstandingBalance,
          updatedAt: nowISO
        }

        tx.updateFields(COLLECTIONS.PROJECTS, projectId, reopenedFields)

        await ensureDeduplicatedNotification(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          clientName: existing.clientName,
          eventType: 'project_reopened',
          severity: 'amber',
          title: 'Completed Project Reopened',
          message: `${existing.clientName} — ${existing.projectTitle} was reopened by the Director (${trimmedReason}). Requires new final approval before completion.`,
          nowISO
        })

        appendAudit(tx, {
          projectId,
          projectTitle: existing.projectTitle,
          actor,
          action: 'project_reopened',
          previousStatus: existing.status,
          newStatus: targetStage,
          previousFinancialStatus: fin.financialStatus,
          newFinancialStatus: fin.financialStatus,
          previousValues: {
            status: existing.status,
            finalApprovalStatus: existing.finalApprovalStatus,
            approvedAt: existing.approvedAt || null
          },
          newValues: {
            status: targetStage,
            finalApprovalStatus: FINAL_APPROVAL_STATUSES.REOPENED,
            closureStatus: CLOSURE_STATUSES.OPEN
          },
          remarks: trimmedReason,
          nowISO
        })

        return {
          ok: true,
          project: { ...existing, ...reopenedFields },
          financials: fin
        }
      })
    }

    case 'director_legacy_review': {
      assertRole(actor, [ROLES.DIRECTOR], 'review and authorize historical project corrections')
      const decisions = Array.isArray(body.decisions)
        ? body.decisions
        : (body.projectId ? [{ projectId: body.projectId, action: body.decisionAction, remarks: body.remarks }] : [])

      if (decisions.length === 0) {
        throw httpError(400, 'No legacy project review decisions provided.')
      }
      if (body.authorized !== true) {
        throw httpError(400, 'Explicit Director authorization is required before applying historical corrections.')
      }

      return repo.runTransaction(async (tx) => {
        const results = []
        for (const item of decisions) {
          const { projectId, action: decisionAction, remarks = '' } = item
          const existing = await tx.getDoc(COLLECTIONS.PROJECTS, projectId)
          if (!existing) throw httpError(404, `Project ${projectId} not found.`)

          const projectPayments = await tx.queryByField(COLLECTIONS.PAYMENTS, 'projectId', projectId)
          const fin = computeProjectFinancials(existing, projectPayments, now)
          const legacy = classifyLegacyProject(existing, fin)

          if (decisionAction === 'return_to_installation') {
            const historicalDate = existing.historicalCompletionDate || existing.officialCompletionDate || existing.updatedAt || null
            const updatedFields = {
              status: 'installation',
              historicalCompletionDate: historicalDate,
              historicalInstallationEvidence: true,
              installationCompleted: existing.installationCompleted === true ? true : true,
              installationCompletedAt: existing.installationCompletedAt || historicalDate || nowISO,
              installationCompletionRemarks: existing.installationCompletionRemarks || 'Historical completion evidence preserved during legacy payment audit.',
              finalApprovalStatus: FINAL_APPROVAL_STATUSES.LEGACY_UNVERIFIED,
              closureStatus: CLOSURE_STATUSES.OPEN,
              projectLocked: false,
              amountPaid: fin.totalAmountReceived,
              balance: fin.outstandingBalance,
              updatedAt: nowISO
            }
            tx.updateFields(COLLECTIONS.PROJECTS, projectId, updatedFields)
            appendAudit(tx, {
              projectId,
              projectTitle: existing.projectTitle,
              actor,
              action: 'legacy_returned_to_installation',
              previousStatus: existing.status,
              newStatus: 'installation',
              previousFinancialStatus: fin.financialStatus,
              newFinancialStatus: fin.financialStatus,
              previousValues: { status: existing.status, balance: fin.outstandingBalance, historicalDate },
              newValues: { status: 'installation', legacyCode: legacy.code },
              remarks: String(remarks || 'Returned legacy unpaid completed project to INSTALLATION.'),
              nowISO
            })
            results.push({ projectId, action: decisionAction, status: 'installation' })
          } else if (decisionAction === 'verify_legacy_completion') {
            if (fin.outstandingBalance > 0 || fin.hasDiscrepancy || !fin.hasValidProjectValue) {
              throw httpError(
                400,
                `Cannot verify legacy completion for ${existing.projectTitle}: ${fin.discrepancyReasons[0] || `Outstanding balance is ${formatGHS(fin.outstandingBalance)}`}.`
              )
            }
            const historicalDate = existing.historicalCompletionDate || existing.officialCompletionDate || existing.updatedAt || nowISO
            const approvalSnapshot = {
              approvedBy: makeActorSnapshot(actor),
              approvedAt: nowISO,
              officialCompletionDate: historicalDate,
              directorRemarks: String(remarks || 'Legacy fully-paid completion verified by Director.'),
              legacyVerification: true
            }
            const updatedFields = {
              status: 'completed',
              historicalCompletionDate: historicalDate,
              installationCompleted: true,
              installationCompletedAt: existing.installationCompletedAt || historicalDate,
              finalApprovalStatus: FINAL_APPROVAL_STATUSES.APPROVED,
              closureStatus: CLOSURE_STATUSES.CLOSED,
              projectLocked: true,
              approvedBy: approvalSnapshot.approvedBy,
              approvedAt: nowISO,
              officialCompletionDate: historicalDate,
              directorRemarks: approvalSnapshot.directorRemarks,
              approvalHistory: [...(Array.isArray(existing.approvalHistory) ? existing.approvalHistory : []), approvalSnapshot],
              updatedAt: nowISO
            }
            tx.updateFields(COLLECTIONS.PROJECTS, projectId, updatedFields)
            appendAudit(tx, {
              projectId,
              projectTitle: existing.projectTitle,
              actor,
              action: 'legacy_completion_verified',
              previousStatus: existing.status,
              newStatus: 'completed',
              previousFinancialStatus: fin.financialStatus,
              newFinancialStatus: fin.financialStatus,
              remarks: approvalSnapshot.directorRemarks,
              nowISO
            })
            results.push({ projectId, action: decisionAction, status: 'completed' })
          } else {
            throw httpError(400, `Unsupported legacy review action: ${decisionAction}`)
          }
        }
        return { ok: true, results }
      })
    }

    case 'director_ack_notification': {
      assertRole(actor, [ROLES.DIRECTOR], 'acknowledge Director notifications')
      const { notificationId } = body
      if (!notificationId) throw httpError(400, 'notificationId is required.')
      return repo.runTransaction(async (tx) => {
        const existing = await tx.getDoc(COLLECTIONS.NOTIFICATIONS, notificationId)
        if (!existing) throw httpError(404, 'Notification not found.')
        tx.updateFields(COLLECTIONS.NOTIFICATIONS, notificationId, {
          acknowledged: true,
          acknowledgedAt: nowISO,
          acknowledgedBy: makeActorSnapshot(actor)
        })
        return { ok: true }
      })
    }

    case 'director_export_audit': {
      assertRole(actor, [ROLES.DIRECTOR], 'export Director financial reports')
      const { filterKey = 'ALL_PROJECTS', recordCount = 0 } = body
      await repo.runTransaction(async (tx) => {
        appendAudit(tx, {
          projectId: 'GLOBAL_EXPORT',
          projectTitle: 'Director Financial Export',
          actor,
          action: 'director_financial_export',
          remarks: `Exported ${recordCount} records with filter ${filterKey}`,
          nowISO
        })
      })
      return { ok: true }
    }

    default:
      throw httpError(400, `Unknown workflow action: ${action}`)
  }
}
