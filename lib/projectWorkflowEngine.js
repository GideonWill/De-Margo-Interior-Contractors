/**
 * Demargo Interior Contractors — Shared Project Payment Verification,
 * Director Approval & Controlled Completion Workflow Engine.
 *
 * Used identically by:
 * - Backend API (/api/project-workflow)
 * - Frontend AdminPanel, Director ProjectPaymentsApprovals, and Client ProjectTracker
 * - Automated acceptance test suite (tests/projectWorkflow.test.mjs)
 */

export const OFFICIAL_STAGES = [
  { key: 'measurement', label: 'Measurement' },
  { key: 'estimate', label: 'Estimate Review' },
  { key: 'fabric', label: 'Fabric Selection' },
  { key: 'production', label: 'Tailoring/Sewing' },
  { key: 'installation', label: 'Installation' },
  { key: 'correction', label: 'Correction/Issues' },
  { key: 'completed', label: 'Completed' }
]

export const PRE_COMPLETION_STAGES = OFFICIAL_STAGES.filter((s) => s.key !== 'completed')

export const ROLES = {
  DIRECTOR: 'director',
  ADMIN: 'admin',
  STAFF: 'staff',
  CLIENT: 'client'
}

export const FINAL_APPROVAL_STATUSES = {
  NOT_READY: 'not_ready',
  AWAITING_DIRECTOR_APPROVAL: 'awaiting_director_approval',
  APPROVED: 'approved',
  REOPENED: 'reopened',
  LEGACY_UNVERIFIED: 'legacy_unverified'
}

export const CLOSURE_STATUSES = {
  OPEN: 'open',
  CLOSED: 'closed'
}

export const OPERATIONAL_INSTALLATION_STATUSES = {
  NOT_STARTED: 'not_started',
  IN_PROGRESS: 'in_progress',
  FINISHED: 'finished'
}

export const FINANCIAL_STATUSES = {
  NO_PAYMENT: 'no_payment',
  PARTIALLY_PAID: 'partially_paid',
  PAYMENT_OUTSTANDING: 'payment_outstanding',
  PAYMENT_DUE: 'payment_due',
  PAYMENT_OVERDUE: 'payment_overdue',
  FULLY_PAID: 'fully_paid',
  DISCREPANCY: 'discrepancy',
  UNCOMMITTED: 'uncommitted',
  CANCELLED: 'cancelled'
}

export const FINANCIAL_STATUS_LABELS = {
  [FINANCIAL_STATUSES.NO_PAYMENT]: 'No payment received',
  [FINANCIAL_STATUSES.PARTIALLY_PAID]: 'Partially paid',
  [FINANCIAL_STATUSES.PAYMENT_OUTSTANDING]: 'Payment outstanding',
  [FINANCIAL_STATUSES.PAYMENT_DUE]: 'Payment due',
  [FINANCIAL_STATUSES.PAYMENT_OVERDUE]: 'Payment overdue',
  [FINANCIAL_STATUSES.FULLY_PAID]: 'Fully paid',
  [FINANCIAL_STATUSES.DISCREPANCY]: 'Financial discrepancy requiring review',
  [FINANCIAL_STATUSES.UNCOMMITTED]: 'Estimate pending approval',
  [FINANCIAL_STATUSES.CANCELLED]: 'Cancelled / Declined'
}

export const DUE_DATE_CLASSIFICATIONS = {
  SETTLED: 'settled',
  NOT_YET_DUE: 'not_yet_due',
  DUE_TODAY: 'due_today',
  DUE_SOON: 'due_soon',
  OVERDUE: 'overdue',
  NO_DUE_DATE: 'no_due_date'
}

export const PROTECTED_COMPLETION_FIELDS = [
  'status',
  'totalAmount',
  'approvedAdditionalWorks',
  'approvedDiscounts',
  'amountPaid',
  'balance',
  'installationCompleted',
  'installationCompletedAt',
  'installationConfirmedBy',
  'installationCompletionRemarks',
  'installationEvidenceUrls',
  'finalApprovalStatus',
  'closureStatus',
  'approvedBy',
  'approvedAt',
  'officialCompletionDate',
  'directorRemarks',
  'projectLocked'
]

export const toPesewas = (amount) => {
  const num = Number(amount)
  if (!Number.isFinite(num)) return 0
  return Math.round((num + Number.EPSILON) * 100)
}

export const fromPesewas = (pesewas) => {
  return Math.round(Number(pesewas) || 0) / 100
}

export const roundCurrency = (amount) => fromPesewas(toPesewas(amount))

export const formatGHS = (amount) => {
  const val = roundCurrency(amount)
  return `GHS ${val.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export const parseDateOnlyISO = (value) => {
  if (!value) return null
  if (typeof value?.toDate === 'function') {
    const d = value.toDate()
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
  }
  if (typeof value?.seconds === 'number') {
    const d = new Date(value.seconds * 1000)
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
  }
  const str = String(value).trim()
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/)
  if (match) {
    const test = new Date(`${match[1]}T00:00:00Z`)
    return isNaN(test.getTime()) ? null : match[1]
  }
  const d = new Date(str)
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

export const toEpochMs = (value) => {
  if (!value) return 0
  if (typeof value?.toDate === 'function') return value.toDate().getTime()
  if (typeof value?.seconds === 'number') return value.seconds * 1000
  const t = new Date(value).getTime()
  return Number.isFinite(t) ? t : 0
}

const diffCalendarDays = (aDateStr, bDateStr) => {
  const a = new Date(`${aDateStr}T00:00:00Z`).getTime()
  const b = new Date(`${bDateStr}T00:00:00Z`).getTime()
  return Math.round((a - b) / (24 * 60 * 60 * 1000))
}

/**
 * Determine operational installation status separately from official lifecycle stage.
 */
export const getOperationalInstallationStatus = (project) => {
  if (!project) {
    return {
      key: OPERATIONAL_INSTALLATION_STATUSES.NOT_STARTED,
      label: 'Installation not started'
    }
  }
  if (project.installationCompleted === true) {
    return {
      key: OPERATIONAL_INSTALLATION_STATUSES.FINISHED,
      label: 'Installation finished'
    }
  }
  if (project.status === 'installation' || project.status === 'correction') {
    return {
      key: OPERATIONAL_INSTALLATION_STATUSES.IN_PROGRESS,
      label: 'Installation in progress'
    }
  }
  if (project.status === 'completed') {
    return {
      key: project.historicalCompletionDate || project.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED
        ? OPERATIONAL_INSTALLATION_STATUSES.FINISHED
        : OPERATIONAL_INSTALLATION_STATUSES.NOT_STARTED,
      label: project.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED
        ? 'Installation finished'
        : 'Legacy completed (unconfirmed installation)'
    }
  }
  return {
    key: OPERATIONAL_INSTALLATION_STATUSES.NOT_STARTED,
    label: 'Installation not started'
  }
}

/**
 * Compute authoritative financial breakdown, discrepancy checks, and due-date classification.
 */
export const computeProjectFinancials = (project, projectPayments = null, referenceDate = new Date()) => {
  const safeProj = project || {}
  const originalEstimate = roundCurrency(safeProj.totalAmount || 0)
  const approvedAdditionalWorks = roundCurrency(safeProj.approvedAdditionalWorks || 0)
  const approvedDiscounts = roundCurrency(safeProj.approvedDiscounts || 0)

  const netValuePesewasRaw =
    toPesewas(originalEstimate) +
    toPesewas(approvedAdditionalWorks) -
    toPesewas(approvedDiscounts)

  const approvedProjectValuePesewas = Math.max(0, netValuePesewasRaw)
  const approvedProjectValue = fromPesewas(approvedProjectValuePesewas)

  const isCancelled = safeProj.status === 'cancelled' || safeProj.status === 'rejected'
  const isDeclined = safeProj.estimateStatus === 'declined'

  let grossVerifiedPesewas = 0
  let totalRefundedPesewas = 0
  let pendingPaymentsPesewas = 0
  let validPaymentCount = 0
  let pendingPaymentCount = 0
  let mostRecentPaymentAt = 0

  const hasLedgerArray = Array.isArray(projectPayments)
  if (hasLedgerArray) {
    for (const pmt of projectPayments) {
      if (!pmt) continue
      const pStatus = String(pmt.status || '').toLowerCase()
      const pType = String(pmt.type || pmt.entryType || 'payment').toLowerCase()
      const amtPesewas = toPesewas(pmt.amount || 0)

      if (['void', 'voided', 'cancelled', 'failed', 'rejected'].includes(pStatus)) {
        continue
      }
      if (pStatus === 'pending') {
        pendingPaymentsPesewas += Math.max(0, amtPesewas)
        pendingPaymentCount += 1
        continue
      }

      const paidMs = toEpochMs(pmt.paidAt || pmt.createdAt)
      if (paidMs > mostRecentPaymentAt) mostRecentPaymentAt = paidMs

      if (['refund', 'reversal', 'chargeback'].includes(pType) || ['refunded', 'reversed'].includes(pStatus) || amtPesewas < 0) {
        totalRefundedPesewas += Math.abs(amtPesewas)
      } else if (['success', 'verified', 'approved', ''].includes(pStatus)) {
        grossVerifiedPesewas += amtPesewas
        validPaymentCount += 1
      }
    }
  }

  const storedPaidPesewas = toPesewas(safeProj.amountPaid || 0)
  const ledgerNetPesewas = grossVerifiedPesewas - totalRefundedPesewas
  const discrepancyReasons = []

  if (netValuePesewasRaw < 0) {
    discrepancyReasons.push('Approved discounts exceed total estimate plus additional works.')
  }
  if (!Number.isFinite(Number(safeProj.totalAmount ?? 0)) || Number(safeProj.totalAmount || 0) < 0) {
    discrepancyReasons.push('Invalid negative or non-numeric project estimate amount.')
  }
  if (approvedAdditionalWorks < 0 || approvedDiscounts < 0) {
    discrepancyReasons.push('Additional works and discounts cannot be negative.')
  }

  let effectivePaidPesewas = storedPaidPesewas
  if (hasLedgerArray) {
    if (projectPayments.length > 0 && validPaymentCount > 0) {
      effectivePaidPesewas = ledgerNetPesewas
      if (Math.abs(storedPaidPesewas - ledgerNetPesewas) > 1) {
        discrepancyReasons.push(
          `Stored amount paid (${formatGHS(fromPesewas(storedPaidPesewas))}) does not match verified payment ledger (${formatGHS(fromPesewas(ledgerNetPesewas))}).`
        )
      }
    } else if (storedPaidPesewas > 0 && validPaymentCount === 0) {
      effectivePaidPesewas = storedPaidPesewas
      discrepancyReasons.push(
        `Project shows ${formatGHS(fromPesewas(storedPaidPesewas))} paid, but no verified payment records exist in ledger.`
      )
    } else if (ledgerNetPesewas < 0) {
      effectivePaidPesewas = 0
      discrepancyReasons.push('Refunds/reversals exceed recorded payments.')
    } else {
      effectivePaidPesewas = Math.max(0, ledgerNetPesewas)
    }
  }

  const totalAmountReceived = fromPesewas(Math.max(0, effectivePaidPesewas))
  const totalRefunded = fromPesewas(totalRefundedPesewas)
  const pendingAmount = fromPesewas(pendingPaymentsPesewas)

  const isEstimateCommitted = Boolean(
    !isCancelled &&
    !isDeclined &&
    (
      safeProj.estimateApproved === true ||
      ['fabric', 'production', 'installation', 'correction', 'completed'].includes(safeProj.status) ||
      effectivePaidPesewas > 0
    )
  )

  const hasValidProjectValue = approvedProjectValuePesewas > 0
  if (!hasValidProjectValue && (safeProj.installationCompleted || safeProj.status === 'installation' || safeProj.status === 'completed')) {
    discrepancyReasons.push('Approved project value is missing or zero.')
  }

  const rawBalancePesewas = approvedProjectValuePesewas - Math.max(0, effectivePaidPesewas)
  const overpaymentAmount = rawBalancePesewas < 0 ? fromPesewas(Math.abs(rawBalancePesewas)) : 0
  if (overpaymentAmount > 0) {
    discrepancyReasons.push(`Overpayment detected: payments exceed approved value by ${formatGHS(overpaymentAmount)}.`)
  }

  const outstandingBalance = hasValidProjectValue
    ? fromPesewas(Math.max(0, rawBalancePesewas))
    : 0

  if (safeProj.status === 'completed' && safeProj.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED) {
    if (outstandingBalance > 0) {
      discrepancyReasons.push(`Approved completed project has an unpaid balance of ${formatGHS(outstandingBalance)}.`)
    }
    if (!safeProj.installationCompleted) {
      discrepancyReasons.push('Approved completed project is missing physical installation confirmation.')
    }
  }

  const paymentCompletionPercent = hasValidProjectValue
    ? Math.min(100, Math.max(0, Math.round((Math.max(0, effectivePaidPesewas) / approvedProjectValuePesewas) * 100)))
    : 0

  // Due date classification (never fabricate due dates)
  const todayStr = parseDateOnlyISO(referenceDate)
  const dueDateStr = parseDateOnlyISO(safeProj.paymentDueDate)
  let dueClassification = DUE_DATE_CLASSIFICATIONS.NO_DUE_DATE
  let overdueDays = 0

  if (hasValidProjectValue && outstandingBalance === 0) {
    dueClassification = DUE_DATE_CLASSIFICATIONS.SETTLED
  } else if (dueDateStr && todayStr) {
    const daysUntilDue = diffCalendarDays(dueDateStr, todayStr)
    if (daysUntilDue < 0) {
      dueClassification = DUE_DATE_CLASSIFICATIONS.OVERDUE
      overdueDays = Math.abs(daysUntilDue)
    } else if (daysUntilDue === 0) {
      dueClassification = DUE_DATE_CLASSIFICATIONS.DUE_TODAY
    } else if (daysUntilDue <= 3) {
      dueClassification = DUE_DATE_CLASSIFICATIONS.DUE_SOON
    } else {
      dueClassification = DUE_DATE_CLASSIFICATIONS.NOT_YET_DUE
    }
  }

  const hasDiscrepancy = discrepancyReasons.length > 0
  const isReceivableEligible = !isCancelled && !isDeclined && isEstimateCommitted && hasValidProjectValue

  let financialStatus = FINANCIAL_STATUSES.NO_PAYMENT
  if (isCancelled || isDeclined) {
    financialStatus = FINANCIAL_STATUSES.CANCELLED
  } else if (hasDiscrepancy) {
    financialStatus = FINANCIAL_STATUSES.DISCREPANCY
  } else if (!isEstimateCommitted || !hasValidProjectValue) {
    financialStatus = FINANCIAL_STATUSES.UNCOMMITTED
  } else if (outstandingBalance === 0) {
    financialStatus = FINANCIAL_STATUSES.FULLY_PAID
  } else if (dueClassification === DUE_DATE_CLASSIFICATIONS.OVERDUE) {
    financialStatus = FINANCIAL_STATUSES.PAYMENT_OVERDUE
  } else if (dueClassification === DUE_DATE_CLASSIFICATIONS.DUE_TODAY || dueClassification === DUE_DATE_CLASSIFICATIONS.DUE_SOON) {
    financialStatus = FINANCIAL_STATUSES.PAYMENT_DUE
  } else if (safeProj.installationCompleted === true) {
    financialStatus = FINANCIAL_STATUSES.PAYMENT_OUTSTANDING
  } else if (totalAmountReceived > 0) {
    financialStatus = FINANCIAL_STATUSES.PARTIALLY_PAID
  }

  return {
    originalEstimate,
    approvedAdditionalWorks,
    approvedDiscounts,
    approvedProjectValue,
    hasValidProjectValue,
    isEstimateCommitted,
    isCancelled,
    isDeclined,
    isReceivableEligible,
    totalAmountReceived,
    totalRefunded,
    pendingAmount,
    pendingPaymentCount,
    validPaymentCount,
    outstandingBalance,
    overpaymentAmount,
    paymentCompletionPercent,
    paymentDueDate: dueDateStr,
    dueClassification,
    overdueDays,
    mostRecentPaymentAt,
    hasDiscrepancy,
    discrepancyReasons,
    financialStatus,
    financialStatusLabel: FINANCIAL_STATUS_LABELS[financialStatus]
  }
}

/**
 * Identify historical/legacy projects requiring Director review before cleanup/migration.
 */
export const classifyLegacyProject = (project, financials) => {
  if (!project) return null
  const fin = financials || computeProjectFinancials(project)
  const isCompleted = project.status === 'completed'
  const isDirectorApproved = project.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED

  if (isCompleted && fin.outstandingBalance > 0) {
    return {
      isLegacy: true,
      code: 'legacy_completed_unpaid',
      label: 'Legacy Completed — Unpaid Balance',
      proposedAction: 'return_to_installation',
      proposedStatus: 'installation',
      summary: `Marked COMPLETED without full payment (Balance: ${formatGHS(fin.outstandingBalance)}). Proposed: return official lifecycle stage to INSTALLATION while preserving historical completion timestamp.`,
      clientTrackerEffect: 'Client tracker will move from Completed back to Installation until balance is settled and Director approves.'
    }
  }

  if (isCompleted && !isDirectorApproved) {
    if (!fin.hasValidProjectValue || fin.hasDiscrepancy) {
      return {
        isLegacy: true,
        code: 'legacy_financial_inconsistency',
        label: 'Legacy Completed — Financial Review Required',
        proposedAction: 'review_financials',
        proposedStatus: 'installation',
        summary: fin.discrepancyReasons[0] || 'Missing or inconsistent financial records on a historically completed project.',
        clientTrackerEffect: 'Remains unchanged until Director authorizes financial correction or reopening.'
      }
    }
    return {
      isLegacy: true,
      code: 'legacy_completed_unverified',
      label: 'Legacy Completed — No Director Approval',
      proposedAction: 'verify_legacy_completion',
      proposedStatus: 'completed',
      summary: 'Balance is zero, but project was completed before the Director verification workflow existed.',
      clientTrackerEffect: 'Remains Completed once Director verifies historical payment evidence.'
    }
  }

  if (!isCompleted && fin.hasDiscrepancy && (project.amountPaid > 0 && fin.validPaymentCount === 0)) {
    return {
      isLegacy: true,
      code: 'legacy_missing_payment_records',
      label: 'Legacy Missing Payment Ledger',
      proposedAction: 'review_financials',
      proposedStatus: project.status,
      summary: fin.discrepancyReasons[0],
      clientTrackerEffect: 'No change to client tracker lifecycle stage.'
    }
  }

  return {
    isLegacy: false,
    code: null,
    label: null,
    proposedAction: null,
    proposedStatus: null,
    summary: null,
    clientTrackerEffect: null
  }
}

/**
 * Evaluate all 8 mandatory completion eligibility rules.
 */
export const evaluateCompletionEligibility = (project, financials, actor = null) => {
  const safeProj = project || {}
  const fin = financials || computeProjectFinancials(safeProj)
  const reasons = []

  const isApprovedCompleted =
    safeProj.status === 'completed' &&
    safeProj.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED

  if (isApprovedCompleted) {
    reasons.push('Project has already been officially completed and Director-approved.')
  } else if (safeProj.status !== 'installation') {
    reasons.push(
      safeProj.status === 'completed'
        ? 'Legacy completed project must be reviewed or reopened before normal final approval.'
        : `Project must be at the INSTALLATION lifecycle stage (currently: ${safeProj.status || 'unknown'}).`
    )
  }

  if (safeProj.installationCompleted !== true) {
    reasons.push('Physical installation has not been confirmed as finished.')
  }

  if (!fin.isEstimateCommitted || !fin.hasValidProjectValue) {
    reasons.push('Approved project value is missing or estimate is not yet approved.')
  }

  if (fin.pendingPaymentCount > 0) {
    reasons.push(`${fin.pendingPaymentCount} client payment proof(s) are still pending verification.`)
  }

  if (fin.outstandingBalance > 0) {
    reasons.push(`Outstanding balance of ${formatGHS(fin.outstandingBalance)} remains unpaid.`)
  }

  if (fin.hasDiscrepancy) {
    reasons.push(...fin.discrepancyReasons)
  }

  const isDirector = actor?.role === ROLES.DIRECTOR
  if (actor && !isDirector) {
    reasons.push('Only the designated Director account can authorize final project completion.')
  }

  const readyForDirector =
    !isApprovedCompleted &&
    safeProj.status === 'installation' &&
    safeProj.installationCompleted === true &&
    fin.isEstimateCommitted &&
    fin.hasValidProjectValue &&
    fin.pendingPaymentCount === 0 &&
    fin.outstandingBalance === 0 &&
    !fin.hasDiscrepancy

  let approvalStatus = FINAL_APPROVAL_STATUSES.NOT_READY
  if (isApprovedCompleted) {
    approvalStatus = FINAL_APPROVAL_STATUSES.APPROVED
  } else if (safeProj.status === 'completed' && !isApprovedCompleted) {
    approvalStatus = FINAL_APPROVAL_STATUSES.LEGACY_UNVERIFIED
  } else if (readyForDirector) {
    approvalStatus = FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL
  } else if (safeProj.finalApprovalStatus === FINAL_APPROVAL_STATUSES.REOPENED) {
    approvalStatus = FINAL_APPROVAL_STATUSES.REOPENED
  }

  let internalBadge = null
  if (isApprovedCompleted) {
    internalBadge = {
      code: 'DIRECTOR_APPROVED_COMPLETED',
      label: 'DIRECTOR APPROVED — COMPLETED',
      tone: 'green'
    }
  } else if (readyForDirector) {
    internalBadge = {
      code: 'AWAITING_DIRECTOR_APPROVAL',
      label: 'INSTALLATION FINISHED — AWAITING DIRECTOR APPROVAL',
      tone: 'amber'
    }
  } else if (safeProj.installationCompleted === true && fin.outstandingBalance > 0) {
    internalBadge = {
      code: 'INSTALLATION_FINISHED_BALANCE_OUTSTANDING',
      label: 'INSTALLATION FINISHED — BALANCE OUTSTANDING',
      tone: 'red'
    }
  } else if (safeProj.status === 'installation') {
    internalBadge = {
      code: 'INSTALLATION_IN_PROGRESS',
      label: 'INSTALLATION IN PROGRESS',
      tone: 'orange'
    }
  } else if (safeProj.status === 'completed') {
    internalBadge = {
      code: 'LEGACY_REVIEW_REQUIRED',
      label: 'LEGACY COMPLETED — REQUIRES DIRECTOR REVIEW',
      tone: 'red'
    }
  }

  return {
    readyForDirector,
    eligible: readyForDirector && (!actor || isDirector),
    reasons,
    approvalStatus,
    internalBadge
  }
}

/**
 * Determine whether a project is locked after official Director approval.
 */
export const isProjectCompletionLocked = (project) => {
  if (!project) return false
  return Boolean(
    project.projectLocked === true ||
    (project.status === 'completed' && project.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED)
  )
}

/**
 * Validate whether an update payload violates lifecycle/post-completion protection rules.
 */
export const validateProjectMutationGuard = (existingProject, updates, actor) => {
  const safeUpdates = updates || {}
  if (isProjectCompletionLocked(existingProject)) {
    const touchedProtected = PROTECTED_COMPLETION_FIELDS.filter((field) => field in safeUpdates)
    if (touchedProtected.length > 0) {
      return {
        allowed: false,
        reason: 'This project is officially COMPLETED and locked. Only the Director may reopen it via REOPEN PROJECT before modifying protected operational or financial fields.'
      }
    }
  }

  if (safeUpdates.status === 'completed' && existingProject?.status !== 'completed') {
    return {
      allowed: false,
      reason: 'Project completion requires confirmed installation, full payment and final approval from the Director through the Project Payments & Final Approvals workflow.'
    }
  }

  const protectedApprovalFields = [
    'finalApprovalStatus',
    'closureStatus',
    'approvedBy',
    'approvedAt',
    'officialCompletionDate',
    'directorRemarks',
    'projectLocked',
    'approvalHistory'
  ]
  for (const field of protectedApprovalFields) {
    if (field in safeUpdates) {
      return {
        allowed: false,
        reason: `Direct modification of '${field}' is prohibited. Use the Director approval or reopen workflow.`
      }
    }
  }

  if (
    ('approvedAdditionalWorks' in safeUpdates || 'approvedDiscounts' in safeUpdates) &&
    actor &&
    ![ROLES.DIRECTOR, ROLES.ADMIN, ROLES.STAFF].includes(actor.role)
  ) {
    return {
      allowed: false,
      reason: 'Insufficient permissions to modify financial adjustments.'
    }
  }

  return { allowed: true, reason: null }
}

/**
 * Build customizable payment reminder text (never claims installation is finished unless confirmed).
 */
export const buildPaymentReminderMessage = (project, financials) => {
  const safeProj = project || {}
  const fin = financials || computeProjectFinancials(safeProj)
  const clientName = safeProj.clientName || 'Valued Client'
  const projectTitle = safeProj.projectTitle || 'your interior project'
  const balanceStr = formatGHS(fin.outstandingBalance).replace(/^GHS\s*/, '')

  const installationLine = safeProj.installationCompleted === true
    ? '\nWe are pleased to note that physical installation work on your project has been completed.\n'
    : '\n'

  return `Dear ${clientName},

Thank you for choosing Demargo Interior Contractors.
${installationLine}We kindly wish to remind you that an outstanding balance of GHS ${balanceStr} remains on your project, ${projectTitle}.

We would appreciate your assistance in settling the outstanding amount so that we can finalize your project records.

Kindly disregard this message if payment has already been made, and please share your payment confirmation with us for verification.

Thank you for your cooperation and continued trust in Demargo Interior Contractors.`
}

/**
 * Strip confidential internal fields before returning project data to the public client tracker.
 */
export const sanitizeProjectForClient = (project) => {
  if (!project) return null
  const {
    directorRemarks,
    approvalHistory,
    approvedBy,
    installationConfirmedBy,
    installationCompletionRemarks,
    installationEvidenceUrls,
    auditNotes,
    internalNotes,
    directorQueueFlag,
    legacyMigrationReview,
    ...publicFields
  } = project

  return publicFields
}

/**
 * Compute full Director dashboard metrics & filter buckets from projects + payments.
 */
export const buildDirectorDashboardData = (projects = [], allPayments = [], referenceDate = new Date()) => {
  const paymentsByProject = new Map()
  for (const p of allPayments) {
    if (!p?.projectId) continue
    if (!paymentsByProject.has(p.projectId)) paymentsByProject.set(p.projectId, [])
    paymentsByProject.get(p.projectId).push(p)
  }

  const enriched = projects.map((project) => {
    const projectPayments = paymentsByProject.get(project.id) || []
    const sortedPayments = [...projectPayments].sort(
      (a, b) => toEpochMs(b.paidAt || b.createdAt) - toEpochMs(a.paidAt || a.createdAt)
    )
    const financials = computeProjectFinancials(project, sortedPayments, referenceDate)
    const operational = getOperationalInstallationStatus(project)
    const eligibility = evaluateCompletionEligibility(project, financials)
    const legacy = classifyLegacyProject(project, financials)

    return {
      ...project,
      projectPayments: sortedPayments,
      financials,
      operational,
      eligibility,
      legacy
    }
  })

  // Summary card metrics (excluding cancelled/declined/uncommitted from receivable calculations)
  let totalPaymentsReceivedPesewas = 0
  let totalOutstandingBalancePesewas = 0
  let finishedOutstandingCount = 0
  let paymentsDueCount = 0
  let overduePaymentsCount = 0
  let fullyPaidInProgressCount = 0
  let awaitingApprovalCount = 0
  let approvedCompletedCount = 0
  let legacyReviewCount = 0
  let discrepanciesCount = 0
  let allOutstandingCount = 0
  let installationInProgressCount = 0

  for (const item of enriched) {
    const { financials: fin, eligibility, legacy } = item

    if (!fin.isCancelled && !fin.isDeclined) {
      totalPaymentsReceivedPesewas += toPesewas(fin.totalAmountReceived)
    }
    if (fin.isReceivableEligible) {
      totalOutstandingBalancePesewas += toPesewas(fin.outstandingBalance)
    }

    if (fin.isReceivableEligible && fin.outstandingBalance > 0) {
      allOutstandingCount += 1
    }
    if (item.status === 'installation' && item.installationCompleted !== true) {
      installationInProgressCount += 1
    }
    if (item.installationCompleted === true && fin.isReceivableEligible && fin.outstandingBalance > 0) {
      finishedOutstandingCount += 1
    }
    if (fin.isReceivableEligible && fin.outstandingBalance > 0 && (fin.dueClassification === DUE_DATE_CLASSIFICATIONS.DUE_TODAY || fin.dueClassification === DUE_DATE_CLASSIFICATIONS.DUE_SOON)) {
      paymentsDueCount += 1
    }
    if (fin.isReceivableEligible && fin.outstandingBalance > 0 && fin.dueClassification === DUE_DATE_CLASSIFICATIONS.OVERDUE) {
      overduePaymentsCount += 1
    }
    if (fin.isReceivableEligible && fin.outstandingBalance === 0 && item.installationCompleted !== true && item.status !== 'completed') {
      fullyPaidInProgressCount += 1
    }
    if (eligibility.approvalStatus === FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL) {
      awaitingApprovalCount += 1
    }
    if (item.status === 'completed' && item.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED) {
      approvedCompletedCount += 1
    }
    if (legacy.isLegacy) {
      legacyReviewCount += 1
    }
    if (fin.hasDiscrepancy) {
      discrepanciesCount += 1
    }
  }

  return {
    records: enriched,
    summary: {
      totalPaymentsReceived: fromPesewas(totalPaymentsReceivedPesewas),
      totalOutstandingBalance: fromPesewas(totalOutstandingBalancePesewas),
      finishedOutstandingCount,
      paymentsDueCount,
      overduePaymentsCount,
      fullyPaidInProgressCount,
      awaitingApprovalCount,
      approvedCompletedCount
    },
    filterCounts: {
      ALL_PROJECTS: enriched.length,
      ALL_OUTSTANDING_BALANCES: allOutstandingCount,
      INSTALLATION_IN_PROGRESS: installationInProgressCount,
      INSTALLATION_FINISHED_PAYMENT_OUTSTANDING: finishedOutstandingCount,
      PAYMENT_DUE: paymentsDueCount,
      OVERDUE_PAYMENTS: overduePaymentsCount,
      FULLY_PAID_INSTALLATION_IN_PROGRESS: fullyPaidInProgressCount,
      AWAITING_DIRECTOR_APPROVAL: awaitingApprovalCount,
      APPROVED_COMPLETED: approvedCompletedCount,
      LEGACY_PROJECTS_REQUIRING_REVIEW: legacyReviewCount,
      FINANCIAL_DISCREPANCIES: discrepanciesCount
    }
  }
}

export const filterDirectorRecords = (records = [], filterKey = 'ALL_PROJECTS', searchQuery = '') => {
  const q = String(searchQuery || '').trim().toLowerCase()

  return records.filter((item) => {
    const fin = item.financials
    let matchesFilter = true

    switch (filterKey) {
      case 'ALL_OUTSTANDING_BALANCES':
        matchesFilter = fin.isReceivableEligible && fin.outstandingBalance > 0
        break
      case 'INSTALLATION_IN_PROGRESS':
        matchesFilter = item.status === 'installation' && item.installationCompleted !== true
        break
      case 'INSTALLATION_FINISHED_PAYMENT_OUTSTANDING':
        matchesFilter = item.installationCompleted === true && fin.isReceivableEligible && fin.outstandingBalance > 0
        break
      case 'PAYMENT_DUE':
        matchesFilter = fin.isReceivableEligible && fin.outstandingBalance > 0 && (fin.dueClassification === DUE_DATE_CLASSIFICATIONS.DUE_TODAY || fin.dueClassification === DUE_DATE_CLASSIFICATIONS.DUE_SOON)
        break
      case 'OVERDUE_PAYMENTS':
        matchesFilter = fin.isReceivableEligible && fin.outstandingBalance > 0 && fin.dueClassification === DUE_DATE_CLASSIFICATIONS.OVERDUE
        break
      case 'FULLY_PAID_INSTALLATION_IN_PROGRESS':
        matchesFilter = fin.isReceivableEligible && fin.outstandingBalance === 0 && item.installationCompleted !== true && item.status !== 'completed'
        break
      case 'AWAITING_DIRECTOR_APPROVAL':
        matchesFilter = item.eligibility?.approvalStatus === FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL
        break
      case 'APPROVED_COMPLETED':
        matchesFilter = item.status === 'completed' && item.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED
        break
      case 'LEGACY_PROJECTS_REQUIRING_REVIEW':
        matchesFilter = Boolean(item.legacy?.isLegacy)
        break
      case 'FINANCIAL_DISCREPANCIES':
        matchesFilter = Boolean(fin.hasDiscrepancy)
        break
      case 'ALL_PROJECTS':
      default:
        matchesFilter = true
    }

    if (!matchesFilter) return false
    if (!q) return true

    return (
      String(item.clientName || '').toLowerCase().includes(q) ||
      String(item.clientPhone || '').toLowerCase().includes(q) ||
      String(item.projectTitle || '').toLowerCase().includes(q) ||
      String(item.id || '').toLowerCase().includes(q) ||
      String(item.projectReference || '').toLowerCase().includes(q) ||
      String(item.serviceAddress || '').toLowerCase().includes(q)
    )
  })
}

export const sortDirectorRecords = (records = [], sortBy = 'highest_outstanding') => {
  return [...records].sort((a, b) => {
    switch (sortBy) {
      case 'lowest_outstanding':
        return a.financials.outstandingBalance - b.financials.outstandingBalance
      case 'payment_due_date': {
        const aDue = a.financials.paymentDueDate ? new Date(`${a.financials.paymentDueDate}T00:00:00Z`).getTime() : Number.MAX_SAFE_INTEGER
        const bDue = b.financials.paymentDueDate ? new Date(`${b.financials.paymentDueDate}T00:00:00Z`).getTime() : Number.MAX_SAFE_INTEGER
        return aDue - bDue
      }
      case 'installation_completion_date':
        return toEpochMs(b.installationCompletedAt) - toEpochMs(a.installationCompletedAt)
      case 'most_recent_payment':
        return (b.financials.mostRecentPaymentAt || 0) - (a.financials.mostRecentPaymentAt || 0)
      case 'oldest_pending_approval': {
        const aAwait = a.eligibility?.approvalStatus === FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL
        const bAwait = b.eligibility?.approvalStatus === FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL
        if (aAwait && !bAwait) return -1
        if (!aAwait && bAwait) return 1
        return toEpochMs(a.installationCompletedAt || a.updatedAt) - toEpochMs(b.installationCompletedAt || b.updatedAt)
      }
      case 'highest_outstanding':
      default:
        return b.financials.outstandingBalance - a.financials.outstandingBalance
    }
  })
}
