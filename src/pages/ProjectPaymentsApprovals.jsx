import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Helmet } from 'react-helmet'
import { Link } from 'react-router-dom'
import {
  subscribeToStaffAuth,
  loginStaffWithEmail,
  logoutStaff
} from '../services/authService'
import {
  fetchDirectorDashboard,
  approveDirectorFinalCompletion,
  reopenDirectorProject,
  reviewLegacyProjects,
  acknowledgeDirectorNotification,
  auditDirectorExport,
  sendPaymentReminderViaWorkflow,
  createStaffAccountViaWorkflow
} from '../services/projectService'
import { sendStaffPasswordReset } from '../services/authService'
import {
  OFFICIAL_STAGES,
  PRE_COMPLETION_STAGES,
  ROLES,
  FINAL_APPROVAL_STATUSES,
  DUE_DATE_CLASSIFICATIONS,
  filterDirectorRecords,
  sortDirectorRecords,
  buildPaymentReminderMessage,
  formatGHS,
  evaluateCompletionEligibility
} from '../../lib/projectWorkflowEngine.js'
import { downloadDirectorFinancialReportExcel } from '../utils/exportDirectorFinancialReport'
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline'

const STAGE_LABEL = Object.fromEntries(OFFICIAL_STAGES.map((s) => [s.key, s.label]))
const RECORDS_PER_PAGE = 15

const FILTER_OPTIONS = [
  { key: 'ALL_PROJECTS', label: 'All Projects' },
  { key: 'ALL_OUTSTANDING_BALANCES', label: 'All Outstanding Balances' },
  { key: 'INSTALLATION_IN_PROGRESS', label: 'Installation In Progress' },
  { key: 'INSTALLATION_FINISHED_PAYMENT_OUTSTANDING', label: 'Installation Finished — Payment Outstanding' },
  { key: 'PAYMENT_DUE', label: 'Payment Due' },
  { key: 'OVERDUE_PAYMENTS', label: 'Overdue Payments' },
  { key: 'FULLY_PAID_INSTALLATION_IN_PROGRESS', label: 'Fully Paid — Installation In Progress' },
  { key: 'AWAITING_DIRECTOR_APPROVAL', label: 'Awaiting Director Approval' },
  { key: 'APPROVED_COMPLETED', label: 'Approved & Completed' },
  { key: 'LEGACY_PROJECTS_REQUIRING_REVIEW', label: 'Legacy Projects Requiring Review' },
  { key: 'FINANCIAL_DISCREPANCIES', label: 'Financial Discrepancies' }
]

const SORT_OPTIONS = [
  { key: 'highest_outstanding', label: 'Highest Outstanding Balance' },
  { key: 'lowest_outstanding', label: 'Lowest Outstanding Balance' },
  { key: 'payment_due_date', label: 'Payment Due Date' },
  { key: 'installation_completion_date', label: 'Installation Completion Date' },
  { key: 'most_recent_payment', label: 'Most Recent Payment' },
  { key: 'oldest_pending_approval', label: 'Oldest Pending Approval' }
]

const viewDocument = (url) => {
  if (!url) return
  if (url.startsWith('data:')) {
    try {
      const [metadata, base64Data] = url.split(',')
      const mimeType = metadata.split(';')[0].split(':')[1] || 'application/octet-stream'
      const binaryString = atob(base64Data)
      const bytes = new Uint8Array(binaryString.length)
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i)
      }
      const blob = new Blob([bytes], { type: mimeType })
      window.open(URL.createObjectURL(blob), '_blank')
      return
    } catch {
      // Fallback below
    }
  }
  window.open(url, '_blank')
}

const formatDateTime = (val) => {
  if (!val) return 'N/A'
  const d = new Date(val)
  if (isNaN(d.getTime())) return String(val)
  return d.toLocaleString('en-GH', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export default function ProjectPaymentsApprovals() {
  const [staffSession, setStaffSession] = useState(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [authError, setAuthError] = useState(null)
  const [emailInput, setEmailInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const [resettingPassword, setResettingPassword] = useState(false)
  const [passwordResetMessage, setPasswordResetMessage] = useState(null)

  // Dashboard state
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [dashboard, setDashboard] = useState(null)
  const [activeFilter, setActiveFilter] = useState('ALL_PROJECTS')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState('highest_outstanding')
  const [currentPage, setCurrentPage] = useState(1)
  const [selectedId, setSelectedId] = useState(null)
  const [mobileView, setMobileView] = useState('list')
  const [detailTab, setDetailTab] = useState('overview') // 'overview' | 'audit'
  const recordsListRef = useRef(null)
  const detailsPanelRef = useRef(null)

  // Approval Modal state
  const [showApproveModal, setShowApproveModal] = useState(false)
  const [directorRemarks, setDirectorRemarks] = useState('')
  const [confirmCheckbox, setConfirmCheckbox] = useState(false)
  const [approving, setApproving] = useState(false)

  // Reopen Modal state
  const [showReopenModal, setShowReopenModal] = useState(false)
  const [reopenReason, setReopenReason] = useState('')
  const [reopenTargetStage, setReopenTargetStage] = useState('installation')
  const [reopenConfirmed, setReopenConfirmed] = useState(false)
  const [reopening, setReopening] = useState(false)

  // Legacy Review Modal state
  const [showLegacyModal, setShowLegacyModal] = useState(false)
  const [legacyAuthorized, setLegacyAuthorized] = useState(false)
  const [processingLegacy, setProcessingLegacy] = useState(false)

  // Payment Reminder Modal state
  const [showReminderModal, setShowReminderModal] = useState(false)
  const [reminderChannel, setReminderChannel] = useState('whatsapp')
  const [reminderMessage, setReminderMessage] = useState('')
  const [confirmDuplicateReminder, setConfirmDuplicateReminder] = useState(false)
  const [sendingReminder, setSendingReminder] = useState(false)

  const [showStaffAccountForm, setShowStaffAccountForm] = useState(false)
  const [staffAccountName, setStaffAccountName] = useState('')
  const [staffAccountEmail, setStaffAccountEmail] = useState('')
  const [staffAccountRole, setStaffAccountRole] = useState(ROLES.STAFF)
  const [creatingStaffAccount, setCreatingStaffAccount] = useState(false)
  const [staffAccountMessage, setStaffAccountMessage] = useState(null)

  const [toast, setToast] = useState({ show: false, message: '', type: 'success' })
  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type })
    setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 4500)
  }

  const loadDashboardData = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await fetchDirectorDashboard()
      setDashboard(data)
      if (selectedId) {
        const stillExists = (data.records || []).some((r) => r.id === selectedId)
        if (!stillExists) setSelectedId(null)
      }
    } catch (err) {
      setLoadError(err.message || 'Unable to load Director financial dashboard.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const unsub = subscribeToStaffAuth(({ user, error }) => {
      setStaffSession(user)
      setAuthError(error || null)
      setAuthChecking(false)
      if (user && user.role === ROLES.DIRECTOR) {
        loadDashboardData()
      } else {
        setDashboard(null)
      }
    })
    return () => unsub()
  }, [])

  useEffect(() => {
    if (!selectedId || mobileView !== 'details') return undefined

    const frame = window.requestAnimationFrame(() => {
      detailsPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [selectedId, mobileView])

  const scrollToSection = (ref) => {
    window.requestAnimationFrame(() => {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const handleFilterChange = (filter) => {
    setActiveFilter(filter)
    setCurrentPage(1)
    scrollToSection(recordsListRef)
  }

  const handlePageChange = (page) => {
    setCurrentPage(page)
    window.requestAnimationFrame(() => {
      recordsListRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      recordsListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const handleLogin = async (e) => {
    e.preventDefault()
    setLoggingIn(true)
    setAuthError(null)
    setPasswordResetMessage(null)
    try {
      const session = await loginStaffWithEmail(emailInput, passwordInput)
      setStaffSession(session)
      setPasswordInput('')
      if (session.role === ROLES.DIRECTOR) {
        await loadDashboardData()
      }
    } catch (err) {
      setAuthError(err.message || 'Sign in failed.')
    } finally {
      setLoggingIn(false)
    }
  }

  const handlePasswordReset = async () => {
    setResettingPassword(true)
    setAuthError(null)
    setPasswordResetMessage(null)
    try {
      await sendStaffPasswordReset(emailInput)
      setPasswordResetMessage({
        type: 'success',
        text: 'Password reset email sent. Check your inbox and follow the instructions to regain access.'
      })
    } catch (err) {
      setPasswordResetMessage({
        type: 'error',
        text: err.message || 'Could not send a password reset email.'
      })
    } finally {
      setResettingPassword(false)
    }
  }

  const handleCreateStaffAccount = async (e) => {
    e.preventDefault()
    if (creatingStaffAccount) return
    setCreatingStaffAccount(true)
    setStaffAccountMessage(null)
    const email = staffAccountEmail.trim().toLowerCase()

    try {
      await createStaffAccountViaWorkflow({
        name: staffAccountName.trim(),
        email,
        role: staffAccountRole
      })
    } catch (err) {
      setStaffAccountMessage({ type: 'error', text: err.message || 'Could not create staff account.' })
      setCreatingStaffAccount(false)
      return
    }

    try {
      await sendStaffPasswordReset(email)
      setStaffAccountMessage({
        type: 'success',
        text: `Account created for ${email}. A password setup email has been sent.`
      })
      setStaffAccountName('')
      setStaffAccountEmail('')
      setStaffAccountRole(ROLES.STAFF)
    } catch (err) {
      setStaffAccountMessage({
        type: 'error',
        text: `Account created for ${email}, but the password setup email could not be sent: ${err.message || 'Unknown error'}. Send a password reset from Firebase Console.`
      })
    } finally {
      setCreatingStaffAccount(false)
    }
  }

  const filteredRecords = useMemo(() => {
    if (!dashboard?.records) return []
    const filtered = filterDirectorRecords(dashboard.records, activeFilter, searchQuery)
    return sortDirectorRecords(filtered, sortBy)
  }, [dashboard, activeFilter, searchQuery, sortBy])

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / RECORDS_PER_PAGE))
  const safeCurrentPage = Math.min(currentPage, totalPages)
  const pageRecords = filteredRecords.slice(
    (safeCurrentPage - 1) * RECORDS_PER_PAGE,
    safeCurrentPage * RECORDS_PER_PAGE
  )
  const firstRecord = filteredRecords.length ? (safeCurrentPage - 1) * RECORDS_PER_PAGE + 1 : 0
  const lastRecord = Math.min(safeCurrentPage * RECORDS_PER_PAGE, filteredRecords.length)

  useEffect(() => {
    if (currentPage !== safeCurrentPage) setCurrentPage(safeCurrentPage)
  }, [currentPage, safeCurrentPage])

  const selectedRecord = useMemo(() => {
    if (!dashboard?.records || !selectedId) return null
    return dashboard.records.find((r) => r.id === selectedId) || null
  }, [dashboard, selectedId])

  const selectedEligibility = useMemo(() => {
    if (!selectedRecord) return null
    return evaluateCompletionEligibility(selectedRecord, selectedRecord.financials, staffSession)
  }, [selectedRecord, staffSession])

  const selectedAuditLogs = useMemo(() => {
    if (!dashboard?.auditLogs || !selectedRecord) return []
    return dashboard.auditLogs.filter((l) => l.projectId === selectedRecord.id)
  }, [dashboard, selectedRecord])

  const selectedReminders = useMemo(() => {
    if (!dashboard?.reminders || !selectedRecord) return []
    return dashboard.reminders.filter((r) => r.projectId === selectedRecord.id)
  }, [dashboard, selectedRecord])

  const handleOpenApproveModal = () => {
    setDirectorRemarks('')
    setConfirmCheckbox(false)
    setShowApproveModal(true)
  }

  const handleConfirmFinalApproval = async () => {
    if (!selectedRecord || approving) return
    setApproving(true)
    try {
      const res = await approveDirectorFinalCompletion({
        projectId: selectedRecord.id,
        remarks: directorRemarks.trim(),
        confirmedCheckbox: confirmCheckbox,
        expectedUpdatedAt: selectedRecord.updatedAt || null,
        expectedBalance: selectedRecord.financials.outstandingBalance,
        expectedAmountPaid: selectedRecord.financials.totalAmountReceived
      })
      setShowApproveModal(false)
      showToast(
        res.message || "Final payment verified successfully. This project has been officially completed and the client's project tracker has been updated.",
        'success'
      )
      await loadDashboardData()
    } catch (err) {
      showToast(err.message || 'Failed to approve final project completion.', 'error')
    } finally {
      setApproving(false)
    }
  }

  const handleConfirmReopen = async () => {
    if (!selectedRecord || reopening) return
    setReopening(true)
    try {
      await reopenDirectorProject({
        projectId: selectedRecord.id,
        reason: reopenReason.trim(),
        confirmed: reopenConfirmed,
        targetStage: reopenTargetStage
      })
      setShowReopenModal(false)
      setReopenReason('')
      setReopenConfirmed(false)
      showToast('Project reopened and synchronized with Admin Panel and Client Tracker.', 'success')
      await loadDashboardData()
    } catch (err) {
      showToast(err.message || 'Failed to reopen project.', 'error')
    } finally {
      setReopening(false)
    }
  }

  const handleLegacyDecision = async (decisions) => {
    if (!legacyAuthorized || processingLegacy) {
      showToast('Please tick the authorization checkbox first.', 'error')
      return
    }
    setProcessingLegacy(true)
    try {
      await reviewLegacyProjects({
        authorized: true,
        decisions
      })
      showToast('Historical project status review applied and logged in audit trail.', 'success')
      await loadDashboardData()
    } catch (err) {
      showToast(err.message || 'Failed to apply legacy review.', 'error')
    } finally {
      setProcessingLegacy(false)
    }
  }

  const handleOpenReminder = () => {
    if (!selectedRecord) return
    setReminderChannel('whatsapp')
    setReminderMessage(buildPaymentReminderMessage(selectedRecord, selectedRecord.financials))
    setConfirmDuplicateReminder(false)
    setShowReminderModal(true)
  }

  const handleSendReminder = async () => {
    if (!selectedRecord || sendingReminder) return
    setSendingReminder(true)
    try {
      await sendPaymentReminderViaWorkflow(selectedRecord.id, {
        channel: reminderChannel,
        message: reminderMessage,
        confirmResend: confirmDuplicateReminder
      })

      const cleanPhone = String(selectedRecord.clientPhone || '').replace(/[^\d+]/g, '')
      if (reminderChannel === 'whatsapp' && cleanPhone) {
        const waPhone = cleanPhone.startsWith('0') ? `233${cleanPhone.slice(1)}` : cleanPhone.replace(/^\+/, '')
        window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(reminderMessage)}`, '_blank')
      } else if (reminderChannel === 'email' && selectedRecord.clientEmail) {
        const subject = encodeURIComponent(`Payment Reminder: ${selectedRecord.projectTitle}`)
        window.open(`mailto:${selectedRecord.clientEmail}?subject=${subject}&body=${encodeURIComponent(reminderMessage)}`, '_blank')
      } else if (reminderChannel === 'copy' && navigator.clipboard) {
        await navigator.clipboard.writeText(reminderMessage)
      }

      setShowReminderModal(false)
      showToast('Payment reminder recorded cleanly.', 'success')
      await loadDashboardData()
    } catch (err) {
      if (err.statusCode === 409) setConfirmDuplicateReminder(true)
      showToast(err.message || 'Could not log payment reminder.', 'error')
    } finally {
      setSendingReminder(false)
    }
  }

  const handleExportFinancialExcel = async () => {
    try {
      const result = downloadDirectorFinancialReportExcel(filteredRecords, {
        filterLabel: activeFilter,
        summary: dashboard?.summary || null
      })
      await auditDirectorExport(activeFilter, result.recordCount).catch(() => {})
      showToast(`Exported ${result.recordCount} project financial records to Excel.`, 'success')
    } catch (err) {
      showToast(err.message || 'Export failed.', 'error')
    }
  }

  if (authChecking) {
    return (
      <main className="min-h-screen bg-[#f8f8f8] flex items-center justify-center p-6">
        <div className="text-xs font-bold uppercase tracking-widest text-slate-600">Verifying Director Access...</div>
      </main>
    )
  }

  // Unauthenticated Director Login Screen
  if (!staffSession) {
    return (
      <main className="min-h-screen bg-[#f8f8f8] text-black flex items-center justify-center px-4 py-16">
        <Helmet>
          <title>Project Payments & Final Approvals • Demargo Director</title>
        </Helmet>
        <div className="max-w-md w-full bg-white border border-slate-200 p-8 shadow-xl relative">
          <div className="absolute top-0 left-0 w-2 h-full bg-demargo-orange" />
          <h1 className="text-xl font-black uppercase tracking-wider text-black">Project Payments & Final Approvals</h1>
          <p className="text-xs text-slate-600 mt-1 mb-6">Restricted exclusively to the designated Company Director account.</p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="director-email" className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Director Email</label>
              <input
                id="director-email"
                type="email"
                required
                value={emailInput}
                onChange={(e) => {
                  setEmailInput(e.target.value)
                  setPasswordResetMessage(null)
                }}
                placeholder="director@demargointerior.com"
                className="w-full px-3 py-2.5 bg-[#f5f5f5] border border-slate-300 text-sm text-black focus:outline-none focus:border-demargo-orange"
              />
            </div>
            <div>
              <label htmlFor="director-password" className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Password</label>
              <div className="relative">
                <input
                  id="director-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full px-3 py-2.5 bg-[#f5f5f5] border border-slate-300 text-sm text-black focus:outline-none focus:border-demargo-orange"
                />
                <button type="button" onClick={() => setShowPass(!showPass)} className="absolute inset-y-0 right-0 px-3 text-slate-500">
                  {showPass ? <EyeSlashIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handlePasswordReset}
              disabled={resettingPassword || loggingIn}
              className="text-xs font-semibold text-slate-700 underline hover:text-black disabled:opacity-50"
            >
              {resettingPassword ? 'Sending reset email...' : 'Forgot your password? Send a reset email'}
            </button>
            {passwordResetMessage && (
              <p
                role="status"
                className={`text-xs border p-2 font-semibold ${
                  passwordResetMessage.type === 'success'
                    ? 'text-green-800 bg-green-50 border-green-200'
                    : 'text-red-700 bg-red-50 border-red-200'
                }`}
              >
                {passwordResetMessage.text}
              </p>
            )}
            {authError && <p className="text-xs text-red-700 bg-red-50 border border-red-200 p-2 font-semibold">{authError}</p>}
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full py-3 bg-demargo-orange text-white font-black uppercase tracking-wider text-xs hover:opacity-90 disabled:opacity-50"
            >
              {loggingIn ? 'Signing In...' : 'Sign In as Director'}
            </button>
            <div className="text-center pt-1">
              <Link to="/admin" className="text-xs font-semibold text-slate-600 hover:underline">
                ← Return to Standard Admin Panel
              </Link>
            </div>
          </form>
        </div>
      </main>
    )
  }

  // Non-Director Access Restriction Screen
  if (staffSession.role !== ROLES.DIRECTOR) {
    return (
      <main className="min-h-screen bg-[#f8f8f8] text-black flex items-center justify-center px-4 py-16">
        <Helmet>
          <title>Restricted Access • Demargo</title>
        </Helmet>
        <div className="max-w-lg w-full bg-white border border-red-300 p-8 shadow-xl space-y-4">
          <div className="inline-block px-3 py-1 bg-red-100 text-red-800 border border-red-300 text-[10px] font-black uppercase tracking-widest">
            Director Authorization Required
          </div>
          <h1 className="text-2xl font-black text-black uppercase">Access Restricted</h1>
          <p className="text-sm text-slate-700 leading-relaxed">
            Your signed-in account (<strong>{staffSession.email}</strong>, role: <strong>{staffSession.role}</strong>) does not have permission to access <strong>Project Payments & Final Approvals</strong>. Only the designated company Director may verify final payments and authorize project completion.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link to="/admin" className="px-4 py-2.5 bg-black text-demargo-orange font-bold text-xs uppercase tracking-wider">
              ← Back to Admin Panel
            </Link>
            <button
              type="button"
              onClick={logoutStaff}
              className="px-4 py-2.5 border border-slate-300 text-slate-700 font-bold text-xs uppercase tracking-wider hover:bg-slate-100"
            >
              Sign Out
            </button>
          </div>
        </div>
      </main>
    )
  }

  const summary = dashboard?.summary || {
    totalPaymentsReceived: 0,
    totalOutstandingBalance: 0,
    finishedOutstandingCount: 0,
    paymentsDueCount: 0,
    overduePaymentsCount: 0,
    fullyPaidInProgressCount: 0,
    awaitingApprovalCount: 0,
    approvedCompletedCount: 0
  }
  const counts = dashboard?.filterCounts || {}
  const legacyCount = dashboard?.legacyMigrationReview?.affectedCount || 0

  const summaryCards = [
    { label: 'Total Payments Received', value: formatGHS(summary.totalPaymentsReceived), filter: 'ALL_PROJECTS', tone: 'green', isMoney: true },
    { label: 'Total Outstanding Balance', value: formatGHS(summary.totalOutstandingBalance), filter: 'ALL_OUTSTANDING_BALANCES', tone: 'red', isMoney: true },
    { label: 'Installations Finished — Payment Outstanding', value: summary.finishedOutstandingCount, filter: 'INSTALLATION_FINISHED_PAYMENT_OUTSTANDING', tone: 'red' },
    { label: 'Payments Due', value: summary.paymentsDueCount, filter: 'PAYMENT_DUE', tone: 'amber' },
    { label: 'Overdue Payments', value: summary.overduePaymentsCount, filter: 'OVERDUE_PAYMENTS', tone: 'red' },
    { label: 'Fully Paid — Installation In Progress', value: summary.fullyPaidInProgressCount, filter: 'FULLY_PAID_INSTALLATION_IN_PROGRESS', tone: 'orange' },
    { label: 'Awaiting Director Approval', value: summary.awaitingApprovalCount, filter: 'AWAITING_DIRECTOR_APPROVAL', tone: 'amber' },
    { label: 'Approved & Completed', value: summary.approvedCompletedCount, filter: 'APPROVED_COMPLETED', tone: 'green' }
  ]

  return (
    <main className="min-h-screen bg-[#f8f8f8] text-black py-10 px-4 md:px-8">
      <Helmet>
        <title>Project Payments & Final Approvals • Demargo Director</title>
      </Helmet>

      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="bg-white border border-slate-200 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black uppercase tracking-wider">
                Director Exclusive Control
              </span>
              <span className="text-xs text-slate-500">Signed in as {staffSession.email}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-black uppercase tracking-tight mt-1">
              Project Payments <span className="text-demargo-orange">&amp; Final Approvals</span>
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Financial verification, payment follow-up, legacy audit review, and official project completion authorization.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/admin"
              className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-black text-xs font-bold uppercase tracking-wider"
            >
              ← Project Directory
            </Link>
            {legacyCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLegacyAuthorized(false)
                  setShowLegacyModal(true)
                }}
                className="px-3.5 py-2 border border-red-300 bg-red-50 hover:bg-red-100 text-red-900 text-xs font-black uppercase tracking-wider"
              >
                Legacy Review ({legacyCount})
              </button>
            )}
            <button
              type="button"
              onClick={handleExportFinancialExcel}
              disabled={!filteredRecords.length}
              className="px-3.5 py-2 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold uppercase tracking-wider disabled:opacity-50"
            >
              Export Financial Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={loadDashboardData}
              disabled={loading}
              className="px-3.5 py-2 bg-black text-demargo-orange text-xs font-bold uppercase tracking-wider hover:bg-slate-900"
            >
              {loading ? 'Syncing...' : '↻ Refresh'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowStaffAccountForm((open) => !open)
                setStaffAccountMessage(null)
              }}
              className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-black text-xs font-bold uppercase tracking-wider"
            >
              {showStaffAccountForm ? 'Close Account Setup' : 'Create Staff Account'}
            </button>
          </div>
        </div>

        {showStaffAccountForm && (
          <section className="bg-white border border-slate-200 p-5">
            <h2 className="text-sm font-black uppercase tracking-wide text-black">Create a staff login</h2>
            <p className="text-xs text-slate-600 mt-1">
              The Director assigns the role. The new user receives a password setup email at the address entered.
              Director access cannot be assigned here.
            </p>
            <form onSubmit={handleCreateStaffAccount} className="grid gap-3 mt-4 sm:grid-cols-2">
              <label className="text-xs font-bold text-slate-700">
                Staff name
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={staffAccountName}
                  onChange={(e) => setStaffAccountName(e.target.value)}
                  className="mt-1 w-full border border-slate-300 px-3 py-2 text-sm font-normal"
                  autoComplete="name"
                />
              </label>
              <label className="text-xs font-bold text-slate-700">
                Email address
                <input
                  required
                  type="email"
                  maxLength={254}
                  value={staffAccountEmail}
                  onChange={(e) => setStaffAccountEmail(e.target.value)}
                  className="mt-1 w-full border border-slate-300 px-3 py-2 text-sm font-normal"
                  autoComplete="email"
                />
              </label>
              <label className="text-xs font-bold text-slate-700">
                Access role
                <select
                  value={staffAccountRole}
                  onChange={(e) => setStaffAccountRole(e.target.value)}
                  className="mt-1 w-full border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
                >
                  <option value={ROLES.STAFF}>Staff</option>
                  <option value={ROLES.ADMIN}>Administrator</option>
                </select>
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={creatingStaffAccount}
                  className="w-full bg-black px-4 py-2.5 text-xs font-black uppercase tracking-wider text-demargo-orange disabled:opacity-50"
                >
                  {creatingStaffAccount ? 'Creating Account...' : 'Create Account & Send Setup Email'}
                </button>
              </div>
            </form>
            {staffAccountMessage && (
              <p
                role="status"
                className={`mt-3 border p-3 text-xs font-semibold ${
                  staffAccountMessage.type === 'success'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-red-300 bg-red-50 text-red-900'
                }`}
              >
                {staffAccountMessage.text}
              </p>
            )}
          </section>
        )}

        {loadError && (
          <div className="bg-red-50 border border-red-300 text-red-900 p-4 text-xs font-semibold">
            {loadError}
          </div>
        )}

        {/* Director Alerts Strip */}
        {(dashboard?.notifications || []).length > 0 && (
          <div className="bg-white border border-amber-300 p-4 space-y-2">
            <div className="text-[11px] font-black uppercase tracking-wider text-amber-900">
              Active Director Alerts ({dashboard.notifications.length})
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {dashboard.notifications.slice(0, 6).map((n) => (
                <div key={n.id} className="p-2.5 bg-amber-50/70 border border-amber-200 text-xs flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(n.projectId)
                      setMobileView('details')
                    }}
                    className="text-left flex-1 cursor-pointer"
                  >
                    <div className="font-bold text-black">{n.title}</div>
                    <div className="text-[11px] text-slate-700 mt-0.5">{n.message}</div>
                  </button>
                  {!n.acknowledged && (
                    <button
                      type="button"
                      onClick={async () => {
                        await acknowledgeDirectorNotification(n.id).catch(() => {})
                        loadDashboardData()
                      }}
                      className="text-[10px] font-bold text-slate-600 hover:text-black shrink-0"
                      title="Acknowledge alert"
                    >
                      ✓
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 8 Clickable Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {summaryCards.map((card) => {
            const isSelected = activeFilter === card.filter
            const accentClass =
              card.tone === 'green'
                ? 'border-l-emerald-600 text-emerald-700'
                : card.tone === 'amber'
                ? 'border-l-amber-500 text-amber-700'
                : card.tone === 'red'
                ? 'border-l-red-600 text-red-700'
                : 'border-l-demargo-orange text-demargo-orange'

            return (
              <button
                key={card.label}
                type="button"
                onClick={() => handleFilterChange(card.filter)}
                className={`text-left bg-white border border-slate-200 border-l-4 ${accentClass} p-4 transition shadow-xs hover:shadow-md cursor-pointer ${
                  isSelected ? 'ring-2 ring-demargo-orange' : ''
                }`}
              >
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  {card.label}
                </span>
                <span className={`block mt-1 font-black ${card.isMoney ? 'text-xl' : 'text-2xl'}`}>
                  {card.value}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {card.isMoney ? 'Monetary Total' : 'Projects'} • Click to filter
                </span>
              </button>
            )
          })}
        </div>

        {/* Two-Column Directory & Details Workspace */}
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Left Column: Searchable, Filterable, Sortable Directory */}
          <div
            className={`${mobileView === 'details' ? 'hidden' : 'block'} lg:block lg:col-span-7 bg-white border border-slate-200 p-5 space-y-4 scroll-mt-20`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <h2 className="text-sm font-black uppercase tracking-wider text-black">
                Project Payment Records Directory ({filteredRecords.length})
              </h2>
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value)
                  setCurrentPage(1)
                }}
                className="bg-[#f5f5f5] border border-slate-300 text-black text-xs px-3 py-1.5 font-semibold"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    Sort: {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setCurrentPage(1)
              }}
              placeholder="Search by client name, phone, project title, reference, or location..."
              className="w-full bg-[#f5f5f5] border border-slate-300 text-black placeholder-slate-500 px-3 py-2 text-xs focus:outline-none focus:border-demargo-orange"
            />

            {/* Filter Pills with Dynamic Counts */}
            <div className="flex flex-wrap gap-1.5 pb-2 border-b border-slate-200">
              {FILTER_OPTIONS.map((f) => {
                const count = counts[f.key] ?? 0
                const isActive = activeFilter === f.key
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => handleFilterChange(f.key)}
                    className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide border transition cursor-pointer ${
                      isActive
                        ? 'bg-black text-demargo-orange border-black'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {f.label} ({count})
                  </button>
                )
              })}
            </div>

            {/* Records List */}
            <div
              ref={recordsListRef}
              data-lenis-prevent="true"
              role="region"
              aria-label="Project payment records"
              tabIndex={0}
              className="space-y-2.5 max-h-[70vh] md:max-h-[760px] overflow-y-auto overscroll-contain touch-pan-y pr-1 scroll-mt-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-demargo-orange"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              {loading && !dashboard ? (
                <div className="py-12 text-center text-xs text-slate-500">Loading live project & payment records...</div>
              ) : filteredRecords.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 italic">No project payment records match this filter.</div>
              ) : (
                pageRecords.map((item) => {
                  const fin = item.financials
                  const op = item.operational
                  const elig = item.eligibility
                  const isSelected = selectedId === item.id

                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        setSelectedId(item.id)
                        setDetailTab('overview')
                        setMobileView('details')
                      }}
                      className={`p-4 border transition cursor-pointer ${
                        isSelected
                          ? 'border-demargo-orange bg-orange-50/40'
                          : 'border-slate-200 bg-white hover:border-black'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-sm text-black">{item.clientName}</span>
                            <span className="text-[10px] font-mono text-slate-500">Ref: {item.projectReference || item.id}</span>
                          </div>
                          <div className="text-xs font-bold text-slate-800 mt-0.5">{item.projectTitle}</div>
                          <div className="text-[11px] text-slate-500">{item.serviceAddress || 'No location recorded'}</div>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <div className="text-xs font-bold text-slate-700">Value: {formatGHS(fin.approvedProjectValue)}</div>
                          <div className="text-xs font-semibold text-emerald-700">Paid: {formatGHS(fin.totalAmountReceived)}</div>
                          <div className={`text-xs font-black ${fin.outstandingBalance > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            Bal: {formatGHS(fin.outstandingBalance)}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-2.5 border-t border-slate-100 text-[10px] font-bold uppercase">
                        <span className="px-2 py-0.5 bg-slate-100 text-slate-800 border border-slate-300">
                          Stage: {STAGE_LABEL[item.status] || item.status}
                        </span>
                        <span className={`px-2 py-0.5 border ${
                          op.key === 'finished'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}>
                          {op.label}
                        </span>
                        <span className={`px-2 py-0.5 border ${
                          fin.hasDiscrepancy || fin.dueClassification === DUE_DATE_CLASSIFICATIONS.OVERDUE
                            ? 'bg-red-50 text-red-800 border-red-200'
                            : fin.outstandingBalance === 0 && fin.hasValidProjectValue
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-900 border-amber-200'
                        }`}>
                          {fin.financialStatusLabel}
                        </span>
                        <span className={`px-2 py-0.5 border ${
                          elig.approvalStatus === FINAL_APPROVAL_STATUSES.APPROVED
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : elig.approvalStatus === FINAL_APPROVAL_STATUSES.AWAITING_DIRECTOR_APPROVAL
                            ? 'bg-amber-500 text-black border-amber-600'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}>
                          Approval: {elig.approvalStatus.replace(/_/g, ' ')}
                        </span>
                        {fin.paymentDueDate && (
                          <span className="text-slate-600 ml-auto font-semibold">
                            Due: {fin.paymentDueDate}
                          </span>
                        )}
                      </div>

                    </div>
                  )
                })
              )}
            </div>
            {filteredRecords.length > 0 && (
              <nav
                aria-label="Project records pagination"
                className="flex flex-col gap-3 border-t border-slate-200 pt-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-[11px] font-semibold text-slate-600" aria-live="polite">
                  Showing {firstRecord}–{lastRecord} of {filteredRecords.length} records
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handlePageChange(safeCurrentPage - 1)}
                    disabled={safeCurrentPage === 1}
                    className="border border-slate-300 px-2.5 py-1.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Previous
                  </button>
                  {Array.from({ length: totalPages }, (_, index) => {
                    const page = index + 1
                    const rangeStart = (page - 1) * RECORDS_PER_PAGE + 1
                    const rangeEnd = Math.min(page * RECORDS_PER_PAGE, filteredRecords.length)
                    return (
                      <button
                        key={page}
                        type="button"
                        onClick={() => handlePageChange(page)}
                        aria-label={`Show records ${rangeStart}–${rangeEnd}`}
                        aria-current={page === safeCurrentPage ? 'page' : undefined}
                        className={`border px-2.5 py-1.5 text-[10px] font-bold ${
                          page === safeCurrentPage
                            ? 'border-black bg-black text-demargo-orange'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {rangeStart}–{rangeEnd}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    onClick={() => handlePageChange(safeCurrentPage + 1)}
                    disabled={safeCurrentPage === totalPages}
                    className="border border-slate-300 px-2.5 py-1.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </nav>
            )}
          </div>

          {/* Right Column: Selected Project Financial Details & Approval Controls */}
          <div
            ref={detailsPanelRef}
            className={`${mobileView === 'list' ? 'hidden' : 'block'} lg:block lg:col-span-5 bg-white border border-slate-200 p-5 space-y-5 scroll-mt-20`}
          >
            {!selectedRecord ? (
              <div className="min-h-[24rem] flex flex-col items-center justify-center text-center p-6 border border-dashed border-slate-300 text-slate-500">
                <span className="text-3xl mb-2">💼</span>
                <h3 className="font-black text-black uppercase text-xs tracking-wider">Select a Project Record</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  Choose any project from the directory to review verified payment history, operational installation confirmation, and authorize completion.
                </p>
              </div>
            ) : (
              <div className="space-y-5 text-xs">
                <div className="lg:hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileView('list')
                      scrollToSection(recordsListRef)
                    }}
                    className="px-3 py-1.5 border border-slate-300 text-xs font-bold uppercase"
                  >
                    ← Back to Directory
                  </button>
                </div>

                {/* Panel Tabs */}
                <div className="flex border-b border-slate-200 gap-4">
                  <button
                    type="button"
                    onClick={() => setDetailTab('overview')}
                    className={`pb-2 text-xs font-black uppercase tracking-wider border-b-2 ${
                      detailTab === 'overview' ? 'border-demargo-orange text-black' : 'border-transparent text-slate-500'
                    }`}
                  >
                    Financial &amp; Approval Overview
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('audit')}
                    className={`pb-2 text-xs font-black uppercase tracking-wider border-b-2 ${
                      detailTab === 'audit' ? 'border-demargo-orange text-black' : 'border-transparent text-slate-500'
                    }`}
                  >
                    Audit Trail ({selectedAuditLogs.length})
                  </button>
                </div>

                {detailTab === 'audit' ? (
                  <div
                    data-lenis-prevent="true"
                    role="region"
                    aria-label="Project audit trail"
                    tabIndex={0}
                    className="space-y-2.5 max-h-[70vh] md:max-h-[680px] overflow-y-auto overscroll-contain touch-pan-y pr-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-demargo-orange"
                    style={{ WebkitOverflowScrolling: 'touch' }}
                  >
                    {selectedAuditLogs.length === 0 ? (
                      <p className="text-slate-500 italic py-6 text-center">No audit events recorded for this project yet.</p>
                    ) : (
                      selectedAuditLogs.map((log) => (
                        <div key={log.id} className="p-3 bg-slate-50 border border-slate-200 space-y-1">
                          <div className="flex justify-between font-bold text-black">
                            <span className="uppercase">{String(log.action || '').replace(/_/g, ' ')}</span>
                            <span className="text-[10px] text-slate-500">{formatDateTime(log.timestamp)}</span>
                          </div>
                          <div className="text-[11px] text-slate-700">
                            By: <strong>{log.actor?.name || log.actor?.email}</strong> ({log.actor?.role})
                          </div>
                          {(log.previousStatus || log.newStatus) && (
                            <div className="text-[10px] text-slate-600">
                              Stage: {log.previousStatus || '—'} → {log.newStatus || '—'}
                            </div>
                          )}
                          {log.remarks && <div className="text-[11px] text-slate-800 italic">"{log.remarks}"</div>}
                        </div>
                      ))
                    )}
                  </div>
                ) : (
                  <>
                    {/* 1. Client Information */}
                    <div className="bg-slate-50 border border-slate-200 p-4 space-y-1.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-demargo-orange">1. Client Information</div>
                      <div className="text-base font-black text-black">{selectedRecord.clientName}</div>
                      <div className="font-bold text-slate-800">{selectedRecord.projectTitle}</div>
                      <div className="text-slate-600">{selectedRecord.projectDescription}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-2 text-[11px] text-slate-700">
                        <div>Phone: <strong>{selectedRecord.clientPhone || 'N/A'}</strong></div>
                        <div>Email: <strong>{selectedRecord.clientEmail || 'N/A'}</strong></div>
                        <div className="sm:col-span-2">Address: <strong>{selectedRecord.serviceAddress || 'N/A'}</strong></div>
                      </div>
                    </div>

                    {/* 2. Operational Information */}
                    <div className="bg-slate-50 border border-slate-200 p-4 space-y-1.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-demargo-orange">2. Operational Installation Status</div>
                      <div className="flex flex-wrap justify-between gap-2">
                        <span>Official Lifecycle Stage: <strong>{STAGE_LABEL[selectedRecord.status] || selectedRecord.status}</strong></span>
                        <span>Internal Status: <strong>{selectedRecord.operational.label}</strong></span>
                      </div>
                      <div>Scheduled Installation: <strong>{formatDateTime(selectedRecord.installationDate)}</strong></div>
                      <div>Installation Confirmed: <strong>{selectedRecord.installationCompleted ? 'Yes (Finished)' : 'No'}</strong></div>
                      {selectedRecord.installationCompleted && (
                        <>
                          <div>Confirmed At: <strong>{formatDateTime(selectedRecord.installationCompletedAt)}</strong></div>
                          <div>Confirmed By: <strong>{selectedRecord.installationConfirmedBy?.name || selectedRecord.installationConfirmedBy?.email || 'Staff'}</strong></div>
                          {selectedRecord.installationCompletionRemarks && (
                            <div>Remarks: <em>{selectedRecord.installationCompletionRemarks}</em></div>
                          )}
                          {(selectedRecord.installationEvidenceUrls || []).length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {selectedRecord.installationEvidenceUrls.map((ev, idx) => (
                                <button key={idx} type="button" onClick={() => viewDocument(ev.url)} className="text-demargo-orange underline font-bold">
                                  📎 {ev.name || `Evidence ${idx + 1}`}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* 3. Financial Information & Progress Bar */}
                    <div className="bg-slate-50 border border-slate-200 p-4 space-y-3">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-black uppercase tracking-wider text-demargo-orange">3. Financial Verification</span>
                        <span className="font-black text-black">{selectedRecord.financials.paymentCompletionPercent}% Paid</span>
                      </div>

                      <div className="w-full h-2.5 bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            selectedRecord.financials.outstandingBalance === 0 ? 'bg-emerald-600' : 'bg-demargo-orange'
                          }`}
                          style={{ width: `${selectedRecord.financials.paymentCompletionPercent}%` }}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div>Original Estimate: <strong>{formatGHS(selectedRecord.financials.originalEstimate)}</strong></div>
                        <div>Additional Works: <strong>{formatGHS(selectedRecord.financials.approvedAdditionalWorks)}</strong></div>
                        <div>Approved Discounts: <strong>{formatGHS(selectedRecord.financials.approvedDiscounts)}</strong></div>
                        <div>Final Approved Value: <strong className="text-black">{formatGHS(selectedRecord.financials.approvedProjectValue)}</strong></div>
                        <div>Total Received: <strong className="text-emerald-700">{formatGHS(selectedRecord.financials.totalAmountReceived)}</strong></div>
                        <div>
                          Outstanding Balance:{' '}
                          <strong className={selectedRecord.financials.outstandingBalance > 0 ? 'text-red-700' : 'text-emerald-700'}>
                            {formatGHS(selectedRecord.financials.outstandingBalance)}
                          </strong>
                        </div>
                        <div>Payment Due Date: <strong>{selectedRecord.financials.paymentDueDate || 'Not Set'}</strong></div>
                        <div>
                          Due Status:{' '}
                          <strong className={selectedRecord.financials.dueClassification === DUE_DATE_CLASSIFICATIONS.OVERDUE ? 'text-red-700' : ''}>
                            {selectedRecord.financials.dueClassification === DUE_DATE_CLASSIFICATIONS.OVERDUE
                              ? `Overdue (${selectedRecord.financials.overdueDays}d)`
                              : selectedRecord.financials.dueClassification.replace(/_/g, ' ')}
                          </strong>
                        </div>
                      </div>

                      {selectedRecord.financials.hasDiscrepancy && (
                        <div className="p-2.5 bg-red-50 border border-red-300 text-red-900 space-y-1">
                          <div className="font-black uppercase text-[10px]">Financial Discrepancies Detected</div>
                          {selectedRecord.financials.discrepancyReasons.map((r, i) => (
                            <div key={i} className="text-[11px]">• {r}</div>
                          ))}
                        </div>
                      )}

                      {/* Complete Payment History */}
                      <div className="pt-2 border-t border-slate-200 space-y-2">
                        <div className="text-[10px] font-black uppercase text-slate-600">
                          Payment History ({selectedRecord.projectPayments.length})
                        </div>
                        {selectedRecord.projectPayments.length === 0 ? (
                          <p className="text-[11px] text-slate-500 italic">No payment ledger transactions recorded.</p>
                        ) : (
                          <div
                            data-lenis-prevent="true"
                            role="region"
                            aria-label="Project payment history"
                            tabIndex={0}
                            className="space-y-1.5 max-h-[40vh] md:max-h-48 overflow-y-auto overscroll-contain touch-pan-y pr-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-demargo-orange"
                            style={{ WebkitOverflowScrolling: 'touch' }}
                          >
                            {selectedRecord.projectPayments.map((p) => (
                              <div key={p.id} className="p-2 bg-white border border-slate-200 flex justify-between items-center gap-2 text-[11px]">
                                <div>
                                  <div className="font-bold text-black">
                                    {formatGHS(p.amount)} • <span className="capitalize">{String(p.paymentMethod || '').replace('_', ' ')}</span>
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    Ref: {p.reference || p.transactionId || p.id} • {formatDateTime(p.paidAt || p.createdAt)}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className={`px-1.5 py-0.5 text-[9px] font-black uppercase ${
                                    p.status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                                  }`}>
                                    {p.status}
                                  </span>
                                  {p.receiptUrl && (
                                    <button type="button" onClick={() => viewDocument(p.receiptUrl)} className="text-demargo-orange underline font-bold text-[10px]">
                                      Receipt
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 4. Approval & Reminder Actions */}
                    <div className="bg-white border border-slate-300 p-4 space-y-3">
                      <div className="text-[10px] font-black uppercase tracking-wider text-black">4. Director Verification &amp; Completion Control</div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div>Approval Status: <strong className="uppercase">{selectedEligibility?.approvalStatus?.replace(/_/g, ' ')}</strong></div>
                        <div>Closure Status: <strong className="uppercase">{selectedRecord.closureStatus || 'open'}</strong></div>
                        {selectedRecord.approvedBy && (
                          <div>Approved By: <strong>{selectedRecord.approvedBy.name || selectedRecord.approvedBy.email}</strong></div>
                        )}
                        {selectedRecord.approvedAt && (
                          <div>Approved At: <strong>{formatDateTime(selectedRecord.approvedAt)}</strong></div>
                        )}
                        {selectedRecord.officialCompletionDate && (
                          <div className="col-span-2">Official Completion Date: <strong>{formatDateTime(selectedRecord.officialCompletionDate)}</strong></div>
                        )}
                        {selectedRecord.directorRemarks && (
                          <div className="col-span-2">Director Remarks: <em>{selectedRecord.directorRemarks}</em></div>
                        )}
                      </div>

                      {!selectedEligibility?.eligible && selectedEligibility?.reasons?.length > 0 && (
                        <div className="p-3 bg-amber-50 border border-amber-300 text-amber-950 space-y-1 text-[11px]">
                          <div className="font-black uppercase text-[10px] text-amber-900">Conditions Preventing Final Approval:</div>
                          {selectedEligibility.reasons.map((reason, idx) => (
                            <div key={idx}>• {reason}</div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-col gap-2 pt-1">
                        <button
                          type="button"
                          disabled={!selectedEligibility?.eligible}
                          onClick={handleOpenApproveModal}
                          className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black uppercase tracking-wider text-xs transition disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
                        >
                          VERIFY FINAL PAYMENT &amp; COMPLETE PROJECT
                        </button>

                        {selectedRecord.financials.outstandingBalance > 0 && selectedRecord.status !== 'completed' && (
                          <button
                            type="button"
                            onClick={handleOpenReminder}
                            className="w-full py-2.5 bg-black hover:bg-slate-900 text-demargo-orange font-black uppercase tracking-wider text-xs transition"
                          >
                            SEND PAYMENT REMINDER ({selectedReminders.length} logged)
                          </button>
                        )}

                        {(selectedRecord.status === 'completed' || selectedRecord.finalApprovalStatus === FINAL_APPROVAL_STATUSES.APPROVED) && (
                          <button
                            type="button"
                            onClick={() => {
                              setReopenReason('')
                              setReopenTargetStage('installation')
                              setReopenConfirmed(false)
                              setShowReopenModal(true)
                            }}
                            className="w-full py-2.5 border border-red-600 text-red-700 hover:bg-red-50 font-black uppercase tracking-wider text-xs transition"
                          >
                            REOPEN PROJECT
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Director Final Approval Confirmation Modal */}
      {showApproveModal && selectedRecord && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => !approving && setShowApproveModal(false)}>
          <div className="bg-white border border-slate-300 max-w-lg w-full p-6 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black uppercase tracking-wider text-black border-b border-slate-200 pb-3">
              Confirm Final Payment &amp; Project Completion
            </h3>

            <div className="bg-slate-50 border border-slate-200 p-4 space-y-1.5 text-xs">
              <div>Client Name: <strong>{selectedRecord.clientName}</strong></div>
              <div>Project Title: <strong>{selectedRecord.projectTitle}</strong></div>
              <div>Installation Status: <strong className="text-emerald-700">{selectedRecord.operational.label}</strong></div>
              <div>Approved Project Value: <strong>{formatGHS(selectedRecord.financials.approvedProjectValue)}</strong></div>
              <div>Total Amount Received: <strong className="text-emerald-700">{formatGHS(selectedRecord.financials.totalAmountReceived)}</strong></div>
              <div>Outstanding Balance: <strong className="text-emerald-700">{formatGHS(selectedRecord.financials.outstandingBalance)}</strong></div>
              <div>Verified Payments: <strong>{selectedRecord.projectPayments.filter((p) => p.status === 'success').length} transaction(s)</strong></div>
            </div>

            <div className="text-xs">
              <label className="block font-bold uppercase text-slate-600 mb-1">Director&apos;s Remarks (Optional)</label>
              <textarea
                rows="2"
                value={directorRemarks}
                onChange={(e) => setDirectorRemarks(e.target.value)}
                placeholder="Enter verification notes or final handover remarks..."
                className="w-full bg-[#f5f5f5] border border-slate-300 p-2.5 text-xs text-black"
              />
            </div>

            <label className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-300 text-xs text-amber-950 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmCheckbox}
                onChange={(e) => setConfirmCheckbox(e.target.checked)}
                className="mt-0.5 accent-demargo-orange"
              />
              <span>
                I confirm that all physical installation work has been completed, all required client payments have been received and verified, no outstanding financial balance remains, and I authorize this project to be officially marked as COMPLETED on both the Demargo admin panel and the client&apos;s project tracker.
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={approving}
                onClick={() => setShowApproveModal(false)}
                className="px-4 py-2.5 border border-slate-300 text-xs font-bold uppercase text-slate-700 hover:bg-slate-100"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={approving || !confirmCheckbox}
                onClick={handleConfirmFinalApproval}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50"
              >
                {approving ? 'Processing Approval...' : 'CONFIRM FINAL APPROVAL & COMPLETE PROJECT'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reopen Project Modal */}
      {showReopenModal && selectedRecord && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => !reopening && setShowReopenModal(false)}>
          <div className="bg-white border border-red-300 max-w-md w-full p-6 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-black uppercase text-red-800 border-b border-slate-200 pb-2">
              Reopen Completed Project
            </h3>
            <p className="text-xs text-slate-700">
              Reopening preserves previous approval records in history, invalidates the active approval, and returns the client tracker to a non-completed stage until a new Director approval is granted.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold uppercase text-slate-600 mb-1">Return Official Stage To</label>
                <select
                  value={reopenTargetStage}
                  onChange={(e) => setReopenTargetStage(e.target.value)}
                  className="w-full bg-[#f5f5f5] border border-slate-300 p-2"
                >
                  {PRE_COMPLETION_STAGES.map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold uppercase text-slate-600 mb-1">Mandatory Reason *</label>
                <textarea
                  rows="3"
                  required
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="E.g., Payment reversal, refund adjustment, or post-handover defect correction..."
                  className="w-full bg-[#f5f5f5] border border-slate-300 p-2.5"
                />
              </div>
              <label className="flex items-center gap-2 font-semibold text-xs text-red-900">
                <input type="checkbox" checked={reopenConfirmed} onChange={(e) => setReopenConfirmed(e.target.checked)} />
                <span>I confirm reopening {selectedRecord.projectTitle} and invalidating its active completion approval.</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setShowReopenModal(false)} className="px-4 py-2 border border-slate-300 text-xs font-bold uppercase">
                Cancel
              </button>
              <button
                type="button"
                disabled={reopening || !reopenReason.trim() || !reopenConfirmed}
                onClick={handleConfirmReopen}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-black uppercase disabled:opacity-50"
              >
                {reopening ? 'Reopening...' : 'Confirm Reopen'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Legacy Migration Review Modal */}
      {showLegacyModal && dashboard?.legacyMigrationReview && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => !processingLegacy && setShowLegacyModal(false)}>
          <div className="bg-white border border-slate-300 max-w-3xl w-full p-6 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-black uppercase text-black">Legacy Historical Projects Review</h3>
                <p className="text-xs text-slate-600">
                  {dashboard.legacyMigrationReview.affectedCount} historical project(s) require authorized Director review. No automatic bulk changes are applied without your authorization.
                </p>
              </div>
              <button type="button" onClick={() => setShowLegacyModal(false)} className="font-bold text-slate-500">✕</button>
            </div>

            <div className="space-y-3 text-xs">
              {dashboard.legacyMigrationReview.items.map((item) => (
                <div key={item.projectId} className="p-3.5 bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <span className="font-black text-black">{item.clientName}</span> — <span className="font-bold">{item.projectTitle}</span>
                    </div>
                    <span className="px-2 py-0.5 bg-red-100 text-red-800 border border-red-200 text-[10px] font-black uppercase">
                      {item.legacy.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div>Current Stage: <strong>{item.currentStatus}</strong></div>
                    <div>Value: <strong>{formatGHS(item.approvedProjectValue)}</strong></div>
                    <div>Paid: <strong>{formatGHS(item.amountPaid)}</strong></div>
                    <div>Balance: <strong className="text-red-700">{formatGHS(item.outstandingBalance)}</strong></div>
                  </div>
                  <div className="text-[11px] text-slate-700">
                    <strong>Proposed Correction:</strong> {item.legacy.summary}
                  </div>
                  <div className="text-[11px] text-amber-900">
                    <strong>Client Tracker Effect:</strong> {item.legacy.clientTrackerEffect}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {item.legacy.code === 'legacy_completed_unpaid' && (
                      <button
                        type="button"
                        disabled={processingLegacy || !legacyAuthorized}
                        onClick={() => handleLegacyDecision([{ projectId: item.projectId, action: 'return_to_installation' }])}
                        className="px-3 py-1.5 bg-black text-demargo-orange text-[10px] font-black uppercase disabled:opacity-40"
                      >
                        Return to INSTALLATION (Preserve Historical Completion)
                      </button>
                    )}
                    {item.legacy.code === 'legacy_completed_unverified' && (
                      <button
                        type="button"
                        disabled={processingLegacy || !legacyAuthorized}
                        onClick={() => handleLegacyDecision([{ projectId: item.projectId, action: 'verify_legacy_completion' }])}
                        className="px-3 py-1.5 bg-emerald-600 text-white text-[10px] font-black uppercase disabled:opacity-40"
                      >
                        Verify Fully-Paid Legacy Completion
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <label className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-950">
              <input type="checkbox" checked={legacyAuthorized} onChange={(e) => setLegacyAuthorized(e.target.checked)} className="mt-0.5" />
              <span>I authorize applying the selected historical status correction(s) and understand this will update the affected client tracker(s) and record an audit trail entry.</span>
            </label>
          </div>
        </div>
      )}

      {/* Payment Reminder Modal */}
      {showReminderModal && selectedRecord && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => !sendingReminder && setShowReminderModal(false)}>
          <div className="bg-white border border-slate-300 max-w-lg w-full p-6 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center border-b border-slate-200 pb-2">
              <h3 className="text-sm font-black uppercase text-black">Send Client Payment Reminder</h3>
              <button type="button" onClick={() => setShowReminderModal(false)} className="font-bold text-slate-500">✕</button>
            </div>
            <div className="space-y-3 text-xs">
              <select
                value={reminderChannel}
                onChange={(e) => setReminderChannel(e.target.value)}
                className="w-full bg-[#f5f5f5] border border-slate-300 p-2"
              >
                <option value="whatsapp">WhatsApp ({selectedRecord.clientPhone || 'No Phone'})</option>
                <option value="email">Email ({selectedRecord.clientEmail || 'No Email'})</option>
                <option value="copy">Copy Message to Clipboard</option>
                <option value="manual">Log Manual Reminder</option>
              </select>
              <textarea
                rows="9"
                value={reminderMessage}
                onChange={(e) => setReminderMessage(e.target.value)}
                className="w-full bg-[#f5f5f5] border border-slate-300 p-3 text-xs leading-relaxed"
              />
              {confirmDuplicateReminder && (
                <div className="p-2 bg-amber-50 border border-amber-300 text-amber-900 font-semibold text-[11px]">
                  A reminder for this balance was already sent in the last 24h. Click again to confirm intentional resend.
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setShowReminderModal(false)} className="px-4 py-2 border border-slate-300 text-xs font-bold uppercase">
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingReminder}
                onClick={handleSendReminder}
                className="px-4 py-2 bg-demargo-orange text-white text-xs font-black uppercase disabled:opacity-50"
              >
                {sendingReminder ? 'Logging...' : confirmDuplicateReminder ? 'Confirm Resend' : 'Send & Log Reminder'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast.show && (
        <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 shadow-lg text-xs font-bold uppercase tracking-wider ${
          toast.type === 'success' ? 'bg-emerald-900 text-emerald-100 border border-emerald-700' : 'bg-red-900 text-red-100 border border-red-700'
        }`}>
          {toast.message}
        </div>
      )}
    </main>
  )
}
