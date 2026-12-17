import React, { useState, useEffect, useRef, useMemo } from 'react'
import { Helmet } from 'react-helmet'
import { Link } from 'react-router-dom'
import {
    getAllProjects,
    getProjectById,
    createProject,
    updateProject,
    updateProjectMessages,
    clearProjectMessages,
    deleteProject,
    recordPayment,
    updateProjectPayment,
    getProjectPayments,
    uploadFile,
    approvePayment,
    deletePayment,
    confirmInstallationFinished,
    updateProjectViaWorkflow,
    recordProjectPaymentViaWorkflow,
    approveProjectPaymentViaWorkflow,
    deleteProjectPaymentViaWorkflow,
    sendPaymentReminderViaWorkflow
} from '../services/projectService'
import {
    loginAdminWithPasscode,
    logoutStaff,
    subscribeToAdminPasscodeAuth
} from '../services/authService'
import {
    OFFICIAL_STAGES,
    ROLES,
    computeProjectFinancials,
    evaluateCompletionEligibility,
    isProjectCompletionLocked,
    buildPaymentReminderMessage,
    formatGHS
} from '../../lib/projectWorkflowEngine.js'
import './AdminPanel.css';
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline';
import { downloadCustomerDemographicsExcel } from '../utils/exportCustomerDemographics';
import { buildClientAnalytics, formatProjectMonth } from '../utils/clientAnalytics';

const STAGES = OFFICIAL_STAGES
const formatAnalyticsGHS = (value) => `GHS ${Number(value || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const formatAnalyticsDate = (value) => {
    if (!value) return 'Date unavailable'
    const date = typeof value?.toDate === 'function'
        ? value.toDate()
        : typeof value?.seconds === 'number'
            ? new Date(value.seconds * 1000)
            : new Date(value)
    return Number.isNaN(date.getTime())
        ? 'Date unavailable'
        : date.toLocaleDateString('en-GH', { day: '2-digit', month: 'short', year: 'numeric' })
}

function AnalyticsProjectTable({ title, projects, tone, thresholdLabel }) {
    const valueClass = tone === 'high' ? 'text-emerald-300' : tone === 'exact' ? 'text-amber-300' : 'text-slate-200'
    return (
        <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl min-w-0">
            <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-black uppercase tracking-wide text-white">{title}</h3>
                <span className="text-[10px] text-slate-500">{projects.length} projects</span>
            </div>
            {projects.length === 0 ? (
                <p className="text-xs text-slate-500 py-5 text-center">No qualifying projects in this period.</p>
            ) : (
                <div
                    data-lenis-prevent="true"
                    role="region"
                    aria-label={`${title} project list`}
                    tabIndex={0}
                    className="max-h-80 overflow-y-auto overscroll-contain touch-pan-y focus:outline-none focus-visible:ring-2 focus-visible:ring-demargo-orange"
                >
                    <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-slate-950 text-[10px] uppercase text-slate-500">
                            <tr>
                                <th className="py-2 pr-3">Client / Project</th>
                                <th className="py-2 pr-3">Recorded</th>
                                <th className="py-2 text-right">Project value</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                            {projects.map((project, index) => (
                                <tr key={project.id || `${project.clientName}-${project.projectTitle}-${index}`}>
                                    <td className="py-2.5 pr-3">
                                        <span className="block font-bold text-white">{project.clientName || 'Unnamed client'}</span>
                                        <span className="block text-[10px] text-slate-400">{project.projectTitle || 'Untitled project'}</span>
                                        <span className="block text-[10px] text-slate-600">{STAGES.find((stage) => stage.key === project.status)?.label || project.status || 'Stage unavailable'}</span>
                                    </td>
                                    <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">{formatAnalyticsDate(project.createdAt)}</td>
                                    <td className={`py-2.5 text-right font-bold whitespace-nowrap ${valueClass}`}>{formatAnalyticsGHS(project.totalAmount)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            <p className="mt-2 text-[10px] text-slate-600">{thresholdLabel}</p>
        </div>
    )
}

function ClientAnalyticsSection({ projects }) {
    const [selectedMonth, setSelectedMonth] = useState('all')
    const analytics = useMemo(() => buildClientAnalytics(projects, selectedMonth), [projects, selectedMonth])
    const valueBands = [
        {
            key: 'above',
            label: `Above GHS ${analytics.threshold.toLocaleString('en-GH')}`,
            count: analytics.highValueProjects.length,
            color: 'bg-emerald-500',
            textColor: 'text-emerald-300'
        },
        {
            key: 'below',
            label: `Below GHS ${analytics.threshold.toLocaleString('en-GH')}`,
            count: analytics.lowValueProjects.length,
            color: 'bg-orange-500',
            textColor: 'text-orange-300'
        },
        {
            key: 'exact',
            label: `Exactly GHS ${analytics.threshold.toLocaleString('en-GH')}`,
            count: analytics.exactThresholdProjects.length,
            color: 'bg-amber-400',
            textColor: 'text-amber-300'
        }
    ]
    const pricedProjectCount = valueBands.reduce((total, band) => total + band.count, 0)

    return (
        <section id="client-analytics" className="scroll-mt-24 bg-slate-900 border border-slate-850 p-6 space-y-5 rounded-3xl shadow-2xl">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-wide">Client Value &amp; Loyalty Analytics</h2>
                    <p className="text-xs text-slate-400 mt-1">
                        Month filters use the recorded project date. Loyalty counts projects across all available history.
                    </p>
                </div>
                <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                    Project month
                    <select
                        value={selectedMonth}
                        onChange={(event) => setSelectedMonth(event.target.value)}
                        className="mt-1 block min-w-48 bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                    >
                        <option value="all">All months</option>
                        {analytics.monthKeys.map((monthKey) => (
                            <option key={monthKey} value={monthKey}>{formatProjectMonth(monthKey)}</option>
                        ))}
                    </select>
                </label>
            </div>

            <p className="text-[10px] text-slate-500">
                Includes approved estimates and projects progressed beyond Estimate; excludes pending/unapproved estimates,
                cancelled and declined records. Zero or missing values are listed separately, not counted as below-budget projects.
            </p>

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {[
                    { label: 'Projects in period', value: analytics.monthProjectCount, tone: 'text-white' },
                    { label: 'Unique clients', value: analytics.monthClientCount, tone: 'text-white' },
                    { label: `Over GHS ${analytics.threshold.toLocaleString('en-GH')}`, value: `${analytics.highValueProjects.length} projects / ${analytics.highValueClients} clients`, tone: 'text-emerald-300' },
                    { label: `Under GHS ${analytics.threshold.toLocaleString('en-GH')}`, value: `${analytics.lowValueProjects.length} projects / ${analytics.lowValueClients} clients`, tone: 'text-orange-300' },
                    { label: 'Exactly GHS 10,000', value: `${analytics.exactThresholdProjects.length} projects`, tone: 'text-amber-300' },
                    { label: 'Repeat clients (2+)', value: analytics.repeatClientCount, tone: 'text-demargo-orange' }
                ].map((card) => (
                    <div key={card.label} className="bg-slate-950 border border-slate-800 p-3 rounded-xl">
                        <span className="block text-[9px] uppercase text-slate-500">{card.label}</span>
                        <span className={`block mt-1 text-sm font-black ${card.tone}`}>{card.value}</span>
                    </div>
                ))}
            </div>

            <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl">
                <div className="flex items-center justify-between gap-2 mb-3">
                    <h3 className="text-xs font-black uppercase tracking-wide text-white">Project Value Distribution</h3>
                    <span className="text-[10px] text-slate-500">{pricedProjectCount} priced projects</span>
                </div>
                {pricedProjectCount === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center">No priced projects in this period.</p>
                ) : (
                    <>
                        <div
                            role="img"
                            aria-label={`Project values: ${valueBands.map((band) => `${band.label}: ${band.count}`).join(', ')}`}
                            className="flex h-4 overflow-hidden rounded-full bg-slate-800"
                        >
                            {valueBands.filter((band) => band.count > 0).map((band) => (
                                <div
                                    key={band.key}
                                    title={`${band.label}: ${band.count} projects`}
                                    className={band.color}
                                    style={{ width: `${(band.count / pricedProjectCount) * 100}%` }}
                                />
                            ))}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
                            {valueBands.map((band) => (
                                <div key={band.key} className="flex items-center justify-between gap-2 text-[10px]">
                                    <span className={`flex items-center gap-2 ${band.textColor}`}>
                                        <span className={`h-2.5 w-2.5 rounded-full ${band.color}`} />
                                        {band.label}
                                    </span>
                                    <span className="font-bold text-white">
                                        {band.count} ({Math.round((band.count / pricedProjectCount) * 100)}%)
                                    </span>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>

            {analytics.missingDateCount > 0 && (
                <p className="text-[10px] text-amber-300">
                    {analytics.missingDateCount} contracted project(s) have no usable recorded date and are omitted from month filtering.
                </p>
            )}
            {analytics.unpricedProjectCount > 0 && (
                <p className="text-[10px] text-amber-300">
                    {analytics.unpricedProjectCount} project(s) in this period have no positive project value and are excluded from value bands.
                </p>
            )}

            <div className="grid lg:grid-cols-2 gap-4">
                <AnalyticsProjectTable
                    title={`Above GHS ${analytics.threshold.toLocaleString('en-GH')}`}
                    projects={analytics.highValueProjects}
                    tone="high"
                    thresholdLabel="Project value is strictly greater than GHS 10,000."
                />
                <AnalyticsProjectTable
                    title={`Below GHS ${analytics.threshold.toLocaleString('en-GH')}`}
                    projects={analytics.lowValueProjects}
                    tone="low"
                    thresholdLabel="Project value is positive and strictly less than GHS 10,000."
                />
                <AnalyticsProjectTable
                    title="Exactly GHS 10,000"
                    projects={analytics.exactThresholdProjects}
                    tone="exact"
                    thresholdLabel="Exactly GHS 10,000 is shown separately."
                />
                <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-3">
                        <h3 className="text-xs font-black uppercase tracking-wide text-white">Repeat Clients — All History</h3>
                        <span className="text-[10px] text-slate-500">{analytics.repeatClientCount} clients</span>
                    </div>
                    {analytics.repeatClients.length === 0 ? (
                        <p className="text-xs text-slate-500 py-5 text-center">No clients have 2+ contracted project records yet.</p>
                    ) : (
                        <div
                            data-lenis-prevent="true"
                            role="region"
                            aria-label="Repeat clients list"
                            tabIndex={0}
                            className="max-h-80 overflow-y-auto overscroll-contain touch-pan-y focus:outline-none focus-visible:ring-2 focus-visible:ring-demargo-orange"
                        >
                            <table className="w-full text-left text-xs">
                                <thead className="sticky top-0 bg-slate-950 text-[10px] uppercase text-slate-500">
                                    <tr>
                                        <th className="py-2 pr-3">Client</th>
                                        <th className="py-2 pr-3 text-right">Projects</th>
                                        <th className="py-2 text-right">Total value</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800">
                                    {analytics.repeatClients.map((client, index) => (
                                        <tr key={`${client.clientEmail || client.clientPhone || client.clientName}-${index}`}>
                                            <td className="py-2.5 pr-3 font-bold text-white">{client.clientName}</td>
                                            <td className="py-2.5 pr-3 text-right text-demargo-orange">{client.projectCount}</td>
                                            <td className="py-2.5 text-right text-slate-200 whitespace-nowrap">{formatAnalyticsGHS(client.totalValue)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <p className="mt-2 text-[10px] text-slate-600">A repeat client has 2+ contracted project records across available history. Missing values are excluded from total value.</p>
                </div>
            </div>
        </section>
    )
}

const viewDocument = (url) => {
    if (!url) return;
    if (url.startsWith('data:')) {
        try {
            const [metadata, base64Data] = url.split(',');
            const mimeType = metadata.split(';')[0].split(':')[1] || 'application/octet-stream';
            const binaryString = atob(base64Data);
            const len = binaryString.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
                bytes[i] = binaryString.charCodeAt(i);
            }
            const blob = new Blob([bytes], { type: mimeType });
            const blobUrl = URL.createObjectURL(blob);
            window.open(blobUrl, '_blank');
        } catch (e) {
            console.error('Failed to parse base64 document:', e);
            window.open(url, '_blank');
        }
    } else {
        window.open(url, '_blank');
    }
};

const getLocalDateTimeString = () => {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
};

function AdminPanel() {
    const [staffSession, setStaffSession] = useState(null)
    const [isAuthenticated, setIsAuthenticated] = useState(false)
    const [passcodeInput, setPasscodeInput] = useState('')
    const [loggingIn, setLoggingIn] = useState(false)
    const [authError, setAuthError] = useState(null);
    const [showPass, setShowPass] = useState(false);

    // Data states
    const [projects, setProjects] = useState([])
    const [payments, setPayments] = useState([])
    const [loading, setLoading] = useState(true)
    const [searchQuery, setSearchQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState('all')
    const [estimateFilter, setEstimateFilter] = useState('all') // 'all' | 'pending_0' | 'active_1_2' | 'stopped_3' | 'approved'
    const [currentPage, setCurrentPage] = useState(1)
    const [mobileView, setMobileView] = useState('list')
    const [hasBeeped, setHasBeeped] = useState(false)

    // Reset to page 1 when search query, status filter, or estimate filter changes
    useEffect(() => {
        setCurrentPage(1)
    }, [searchQuery, statusFilter, estimateFilter])

    // Modals & Selection
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [showExportModal, setShowExportModal] = useState(false)
    const [exportScope, setExportScope] = useState('all') // 'all' | 'filtered'
    const [exporting, setExporting] = useState(false)
    const [selectedProject, setSelectedProject] = useState(null)
    const [projectPayments, setProjectPayments] = useState([])
    const [loadingPayments, setLoadingPayments] = useState(false)

    // Delete confirmation & toast
    const [deleteConfirm, setDeleteConfirm] = useState({ show: false, id: null, name: '' })
    const [deleting, setDeleting] = useState(false)
    const [creatingProject, setCreatingProject] = useState(false)
    const [toast, setToast] = useState({ show: false, message: '', type: 'success' })

    const showToast = (message, type = 'success') => {
        setToast({ show: true, message, type })
        setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 3000)
    }

    // Create Project Form
    const [newProjData, setNewProjData] = useState({
        clientName: '',
        clientEmail: '',
        clientPhone: '',
        projectTitle: '',
        projectDescription: '',
        serviceAddress: '',
        totalAmount: '0',
        measurementDate: '',
        installationDate: ''
    })

    // Edit Project Details Form
    const [editProjData, setEditProjData] = useState({
        status: '',
        clientName: '',
        clientEmail: '',
        clientPhone: '',
        projectTitle: '',
        projectDescription: '',
        serviceAddress: '',
        totalAmount: 0,
        measurementDate: '',
        measurementNotes: '',
        estimatePdfUrls: [],
        estimateApproved: false,
        estimateFollowUps: [],
        estimateStatus: 'pending_review',
        estimateSentDate: '',
        selectedFabrics: '',
        installationDate: '',
        measurementPdfUrls: [],
        paymentDueDate: '',
        approvedAdditionalWorks: 0,
        approvedDiscounts: 0
    })

    // Installation Completion Confirmation state
    const [installConfirmRemarks, setInstallConfirmRemarks] = useState('')
    const [installEvidenceFile, setInstallEvidenceFile] = useState(null)
    const [confirmingInstallation, setConfirmingInstallation] = useState(false)

    // Payment Reminder modal state
    const [showReminderModal, setShowReminderModal] = useState(false)
    const [reminderChannel, setReminderChannel] = useState('whatsapp')
    const [reminderMessage, setReminderMessage] = useState('')
    const [sendingReminder, setSendingReminder] = useState(false)
    const [confirmDuplicateReminder, setConfirmDuplicateReminder] = useState(false)

    // Follow-Up Logger Form States
    const [showFollowUpForm, setShowFollowUpForm] = useState(false)
    const [newFollowUp, setNewFollowUp] = useState({
        channel: 'call',
        outcome: 'promised_review',
        date: getLocalDateTimeString(),
        notes: ''
    })
    const [savingFollowUp, setSavingFollowUp] = useState(false)
    const [updatingProject, setUpdatingProject] = useState(false)

    // Follow-up edit state
    const [editingFollowUpId, setEditingFollowUpId] = useState(null)
    const [editFollowUpData, setEditFollowUpData] = useState({
        channel: 'call',
        outcome: 'promised_review',
        date: '',
        notes: ''
    })
    const [savingEditFollowUp, setSavingEditFollowUp] = useState(false)

    const [uploadingPdf, setUploadingPdf] = useState(false)
    const [uploadingEstimatePdf, setUploadingEstimatePdf] = useState(false)

    const [replyInput, setReplyInput] = useState('')
    const [sendingReply, setSendingReply] = useState(false)
    const messagesListRef = useRef(null)
    const selectedProjectRef = useRef(null)

    // Manual Payment Logger Form
    const [manualPayment, setManualPayment] = useState({
        amount: '',
        method: 'cash',
        reference: ''
    })
    const [loggingPayment, setLoggingPayment] = useState(false)
    const [manualPaymentFile, setManualPaymentFile] = useState(null)

    // Check Firebase Staff/Director authentication on mount
    useEffect(() => {
        const unsubscribe = subscribeToAdminPasscodeAuth(({ user, error }) => {
            if (user) {
                setStaffSession(user)
                setIsAuthenticated(true)
                setAuthError(null)
                fetchData()
            } else {
                setStaffSession(null)
                setIsAuthenticated(false)
                setProjects([])
                setPayments([])
                if (error) setAuthError(error)
                setLoading(false)
            }
        })
        return () => unsubscribe()
    }, [])

    // Login function (server-verified shared admin passcode)
    const handleLogin = async (e) => {
        e.preventDefault()
        setLoggingIn(true)
        setAuthError(null)
        try {
            const session = await loginAdminWithPasscode(passcodeInput)
            setStaffSession(session)
            setIsAuthenticated(true)
            setPasscodeInput('')
            await fetchData()
        } catch (err) {
            setAuthError(err.message || 'Admin sign-in failed. Check the login code and server configuration.')
        } finally {
            setLoggingIn(false)
        }
    }

    // Logout function
    const handleLogout = async () => {
        await logoutStaff()
        setStaffSession(null)
        setIsAuthenticated(false)
        setProjects([])
        setPayments([])
    }

    // Fetch projects from service
    const fetchData = async () => {
        setLoading(true)
        try {
            const data = await getAllProjects()
            setProjects(data)
            // Load all payments to track pending client submissions
            try {
                const { getProjectPayments } = await import('../services/projectService')
                const allPaymentArrays = await Promise.all(data.map(p => getProjectPayments(p.id)))
                const allPayments = allPaymentArrays.flat()
                setPayments(allPayments)
            } catch (payErr) {
                console.warn('Could not load all payments:', payErr)
            }
        } catch (err) {
            console.error('Error fetching admin data:', err)
        } finally {
            setLoading(false)
        }
    }

    // Beep sound trigger when there are installations scheduled for today or tomorrow
    useEffect(() => {
        if (loading || projects.length === 0 || hasBeeped) return

        const getLocalDateString = (d) => {
            const year = d.getFullYear()
            const month = String(d.getMonth() + 1).padStart(2, '0')
            const day = String(d.getDate()).padStart(2, '0')
            return `${year}-${month}-${day}`
        }
        const now = new Date()
        const todayStr = getLocalDateString(now)
        const tomorrowVal = new Date(now)
        tomorrowVal.setDate(tomorrowVal.getDate() + 1)
        const tomorrowStr = getLocalDateString(tomorrowVal)

        const dueInstallations = projects.filter(p => {
            if (p.status === 'completed' || !p.installationDate) return false
            const pDateStr = p.installationDate.split('T')[0]
            return pDateStr === todayStr || pDateStr === tomorrowStr
        })

        if (dueInstallations.length > 0) {
            const playAlert = () => {
                try {
                    const audioCtx = new (window.AudioContext || window.webkitAudioContext)()
                    
                    const beep = (freq, duration, delay) => {
                        setTimeout(() => {
                            const osc = audioCtx.createOscillator()
                            const gain = audioCtx.createGain()
                            osc.type = 'sine'
                            osc.frequency.value = freq
                            gain.gain.setValueAtTime(0.15, audioCtx.currentTime)
                            gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration)
                            osc.connect(gain)
                            gain.connect(audioCtx.destination)
                            osc.start()
                            osc.stop(audioCtx.currentTime + duration)
                        }, delay)
                    }

                    // Play double beep alert
                    beep(880, 0.12, 0)
                    beep(880, 0.12, 180)

                    setHasBeeped(true)
                    window.removeEventListener('click', playAlert)
                    window.removeEventListener('keydown', playAlert)
                } catch (err) {
                    console.error('AudioContext error:', err)
                }
            }

            playAlert()
            window.addEventListener('click', playAlert)
            window.addEventListener('keydown', playAlert)
            return () => {
                window.removeEventListener('click', playAlert)
                window.removeEventListener('keydown', playAlert)
            }
        }
    }, [projects, loading, hasBeeped])

    const handleSelectProject = async (projOrId) => {
        const proj = typeof projOrId === 'string' ? await getProjectById(projOrId) : projOrId
        
        // Recalculate balance to ensure accuracy
        const recalculatedBalance = Math.max(0, (proj.totalAmount || 0) - (proj.amountPaid || 0))
        const updatedProj = { ...proj, balance: recalculatedBalance }
        
        // Mark all messages as read by admin
        const unreadAdmin = (updatedProj.messages || []).some(msg => msg.sender === 'client' && !msg.readByAdmin)
        if (unreadAdmin) {
            const updatedMessages = (updatedProj.messages || []).map(msg =>
                msg.sender === 'client' ? { ...msg, readByAdmin: true } : msg
            )
            updatedProj.messages = updatedMessages
            setProjects(prev => prev.map(p => p.id === updatedProj.id ? { ...p, messages: updatedMessages } : p))
            updateProjectMessages(updatedProj.id, updatedMessages).catch(err => {
                console.error('Could not mark client messages read:', err)
            })
        }

        setSelectedProject(updatedProj)
        
        const mUrls = updatedProj.measurementPdfUrls && Array.isArray(updatedProj.measurementPdfUrls)
            ? updatedProj.measurementPdfUrls
            : (updatedProj.measurementPdfUrl ? [{ name: 'Legacy Measurement PDF.pdf', url: updatedProj.measurementPdfUrl }] : [])

        const eUrls = updatedProj.estimatePdfUrls && Array.isArray(updatedProj.estimatePdfUrls)
            ? updatedProj.estimatePdfUrls
            : (updatedProj.estimatePdfUrl ? [{ name: 'Legacy Estimate PDF.pdf', url: updatedProj.estimatePdfUrl }] : [])

        setEditProjData({
            status: updatedProj.status || 'measurement',
            clientName: updatedProj.clientName || '',
            clientEmail: updatedProj.clientEmail || '',
            clientPhone: updatedProj.clientPhone || '',
            projectTitle: updatedProj.projectTitle || '',
            projectDescription: updatedProj.projectDescription || '',
            serviceAddress: updatedProj.serviceAddress || '',
            totalAmount: updatedProj.totalAmount || 0,
            measurementDate: updatedProj.measurementDate || '',
            measurementNotes: updatedProj.measurementNotes || '',
            estimatePdfUrls: eUrls,
            estimateApproved: updatedProj.estimateApproved || false,
            estimateFollowUps: updatedProj.estimateFollowUps || [],
            estimateStatus: updatedProj.estimateStatus || (updatedProj.estimateApproved ? 'approved' : 'pending_review'),
            estimateSentDate: updatedProj.estimateSentDate || '',
            selectedFabrics: updatedProj.selectedFabrics || '',
            installationDate: updatedProj.installationDate || '',
            measurementPdfUrls: mUrls,
            paymentDueDate: updatedProj.paymentDueDate || '',
            approvedAdditionalWorks: updatedProj.approvedAdditionalWorks || 0,
            approvedDiscounts: updatedProj.approvedDiscounts || 0
        })
        setInstallConfirmRemarks('')
        setInstallEvidenceFile(null)
        
        // Reset follow-up logger form
        setShowFollowUpForm(false)
        setEditingFollowUpId(null)
        setNewFollowUp({
            channel: 'call',
            outcome: 'promised_review',
            date: getLocalDateTimeString(),
            notes: ''
        })

        // Reset manual payment logger
        setManualPayment({ amount: '', method: 'cash', reference: '' })

        // Fetch payments ledger for this project
        setLoadingPayments(true)
        try {
            const pmts = await getProjectPayments(proj.id)
            pmts.sort((a, b) => new Date(b.createdAt || b.paidAt) - new Date(a.createdAt || a.paidAt))
            setProjectPayments(pmts)
        } catch (err) {
            console.error('Error fetching payments:', err)
        } finally {
            setLoadingPayments(false)
        }

        setMobileView('details')
        if (window.innerWidth < 1024) {
            window.scrollTo({ top: 0, behavior: 'instant' })
        }
    }

    React.useEffect(() => {
        if (!selectedProject || !selectedProjectRef.current) return
        if (window.innerWidth >= 1024) {
            selectedProjectRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
    }, [selectedProject?.id])

    // Create new project
    const handleCreateProject = async (e) => {
        e.preventDefault()
        setCreatingProject(true)
        try {
            const amount = parseFloat(newProjData.totalAmount) || 0
            const projectId = await createProject({
                clientName: newProjData.clientName.trim(),
                clientEmail: (newProjData.clientEmail || '').trim().toLowerCase(),
                clientPhone: newProjData.clientPhone.trim(),
                projectTitle: newProjData.projectTitle.trim(),
                projectDescription: newProjData.projectDescription.trim(),
                serviceAddress: newProjData.serviceAddress.trim(),
                totalAmount: amount,
                messages: [],
                status: 'measurement',
                measurementDate: newProjData.measurementDate || '',
                installationDate: newProjData.installationDate || ''
            })
            await fetchData()
            setNewProjData({
                clientName: '',
                clientEmail: '',
                clientPhone: '',
                projectTitle: '',
                projectDescription: '',
                serviceAddress: '',
                totalAmount: '0',
                measurementDate: '',
                installationDate: ''
            })
            setShowCreateModal(false)
            showToast('Project created successfully.', 'success')
        } catch (err) {
            console.error('Create error:', err)
            const message = err?.message || 'Please check Firebase rules or network connectivity.'
            showToast(`Failed to create project: ${message}`, 'error')
        } finally {
            setCreatingProject(false)
        }
    }

    // Update generic project properties
    const handleUpdateProject = async (e) => {
        if (e && e.preventDefault) e.preventDefault()
        if (!selectedProject || updatingProject) return
        setUpdatingProject(true)
        try {
            const total = Number(editProjData.totalAmount) || 0
            const updatePayload = {
                status: editProjData.status,
                clientName: editProjData.clientName.trim(),
                clientEmail: (editProjData.clientEmail || '').trim().toLowerCase(),
                clientPhone: editProjData.clientPhone.trim(),
                projectTitle: editProjData.projectTitle.trim(),
                projectDescription: editProjData.projectDescription.trim(),
                serviceAddress: editProjData.serviceAddress.trim(),
                totalAmount: total,
                approvedAdditionalWorks: Number(editProjData.approvedAdditionalWorks) || 0,
                approvedDiscounts: Number(editProjData.approvedDiscounts) || 0,
                paymentDueDate: editProjData.paymentDueDate || '',
                measurementDate: editProjData.measurementDate,
                measurementNotes: editProjData.measurementNotes,
                estimatePdfUrls: editProjData.estimatePdfUrls,
                estimatePdfUrl: editProjData.estimatePdfUrls.length > 0 ? editProjData.estimatePdfUrls[0].url : '',
                estimateApproved: editProjData.estimateApproved,
                estimateFollowUps: editProjData.estimateFollowUps || [],
                estimateStatus: editProjData.estimateStatus || (editProjData.estimateApproved ? 'approved' : 'pending_review'),
                estimateSentDate: editProjData.estimateSentDate || '',
                selectedFabrics: editProjData.selectedFabrics,
                installationDate: editProjData.installationDate,
                measurementPdfUrls: editProjData.measurementPdfUrls,
                measurementPdfUrl: editProjData.measurementPdfUrls.length > 0 ? editProjData.measurementPdfUrls[0].url : ''
            }

            if (isProjectCompletionLocked(selectedProject)) {
                showToast('This project is officially COMPLETED and locked. Only the Director may reopen it.', 'error')
                setUpdatingProject(false)
                return
            }

            if (updatePayload.status === 'completed' && selectedProject.status !== 'completed') {
                showToast('Project completion requires confirmed installation, full payment and final approval from the Director.', 'error')
                setUpdatingProject(false)
                return
            }

            if (staffSession?.backendVerified) {
                await updateProjectViaWorkflow(selectedProject.id, updatePayload)
            } else {
                await updateProject(selectedProject.id, updatePayload)
            }
            showToast('Saved successfully! Project details updated.', 'success')
            
            // Reload all data & select refreshed project
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) {
                handleSelectProject(freshProj)
            }
        } catch (err) {
            console.error('Update error:', err)
            showToast(err.message || 'Failed to save project updates.', 'error')
        } finally {
            setUpdatingProject(false)
        }
    }

    const handleConfirmInstallationFinished = async () => {
        if (!selectedProject || confirmingInstallation) return
        setConfirmingInstallation(true)
        try {
            let evidenceUrls = []
            if (installEvidenceFile) {
                const path = `receipts/install_evidence_${selectedProject.id}_${Date.now()}_${installEvidenceFile.name}`
                const url = await uploadFile(path, installEvidenceFile)
                evidenceUrls.push({ name: installEvidenceFile.name, url })
            }

            if (staffSession?.backendVerified) {
                await confirmInstallationFinished(selectedProject.id, {
                    remarks: installConfirmRemarks.trim(),
                    evidenceUrls
                })
            } else {
                await updateProject(selectedProject.id, {
                    status: 'installation',
                    installationCompleted: true,
                    installationCompletedAt: new Date().toISOString(),
                    installationConfirmedBy: {
                        uid: staffSession?.uid || 'local-staff',
                        email: staffSession?.email || '',
                        name: staffSession?.name || 'Admin',
                        role: staffSession?.role || 'admin'
                    },
                    installationCompletionRemarks: installConfirmRemarks.trim(),
                    installationEvidenceUrls: evidenceUrls
                })
            }

            showToast('Physical installation confirmed finished. Official stage remains INSTALLATION until full payment & Director approval.', 'success')
            setInstallConfirmRemarks('')
            setInstallEvidenceFile(null)

            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) handleSelectProject(freshProj)
        } catch (err) {
            console.error('Installation confirmation error:', err)
            showToast(err.message || 'Failed to confirm installation completion.', 'error')
        } finally {
            setConfirmingInstallation(false)
        }
    }

    const handleOpenReminderModal = () => {
        if (!selectedProject) return
        const fin = computeProjectFinancials(selectedProject, projectPayments)
        if (fin.outstandingBalance <= 0) {
            showToast('No outstanding balance remains on this project.', 'error')
            return
        }
        setReminderChannel('whatsapp')
        setReminderMessage(buildPaymentReminderMessage(selectedProject, fin))
        setConfirmDuplicateReminder(false)
        setShowReminderModal(true)
    }

    const handleSendPaymentReminder = async () => {
        if (!selectedProject || sendingReminder) return
        setSendingReminder(true)
        try {
            if (staffSession?.backendVerified) {
                await sendPaymentReminderViaWorkflow(selectedProject.id, {
                    channel: reminderChannel,
                    message: reminderMessage,
                    confirmResend: confirmDuplicateReminder
                })
            }

            const cleanPhone = String(selectedProject.clientPhone || '').replace(/[^\d+]/g, '')
            if (reminderChannel === 'whatsapp' && cleanPhone) {
                const waPhone = cleanPhone.startsWith('0') ? `233${cleanPhone.slice(1)}` : cleanPhone.replace(/^\+/, '')
                window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(reminderMessage)}`, '_blank')
            } else if (reminderChannel === 'email' && selectedProject.clientEmail) {
                const subject = encodeURIComponent(`Payment Reminder: ${selectedProject.projectTitle}`)
                window.open(`mailto:${selectedProject.clientEmail}?subject=${subject}&body=${encodeURIComponent(reminderMessage)}`, '_blank')
            } else if (reminderChannel === 'copy' && navigator.clipboard) {
                await navigator.clipboard.writeText(reminderMessage)
            }

            showToast(
                reminderChannel === 'whatsapp'
                    ? 'WhatsApp reminder opened and logged (delivery awaits client confirmation).'
                    : reminderChannel === 'copy'
                    ? 'Reminder message copied to clipboard and logged.'
                    : 'Payment reminder logged successfully.',
                'success'
            )
            setShowReminderModal(false)
        } catch (err) {
            if (err.statusCode === 409) {
                setConfirmDuplicateReminder(true)
            }
            showToast(err.message || 'Could not send payment reminder.', 'error')
        } finally {
            setSendingReminder(false)
        }
    }

    // Follow-up outreach handlers (3-touch limit)
    const handleLogFollowUp = async (e) => {
        if (e && e.preventDefault) e.preventDefault()
        if (!selectedProject || savingFollowUp) return
        const currentFollowUps = editProjData.estimateFollowUps || []
        if (currentFollowUps.length >= 3) {
            showToast('Outreach halted: maximum of 3 follow-ups already reached for this client.', 'error')
            return
        }

        setSavingFollowUp(true)
        const nextAttempt = currentFollowUps.length + 1
        const newEntry = {
            id: `fu-${Date.now()}`,
            attempt: nextAttempt,
            channel: newFollowUp.channel || 'call',
            outcome: newFollowUp.outcome || 'promised_review',
            date: newFollowUp.date ? new Date(newFollowUp.date).toISOString() : new Date().toISOString(),
            notes: (newFollowUp.notes || '').trim(),
            loggedBy: 'Admin'
        }

        const updatedFollowUps = [...currentFollowUps, newEntry]
        let newStatus = editProjData.estimateStatus || 'in_followup'
        if (nextAttempt >= 3) {
            newStatus = 'max_reached_stopped'
        } else if (newStatus === 'pending_review' || !newStatus) {
            newStatus = 'in_followup'
        }

        const sentDate = editProjData.estimateSentDate || new Date().toISOString()

        try {
            await updateProject(selectedProject.id, {
                estimateFollowUps: updatedFollowUps,
                estimateStatus: newStatus,
                estimateSentDate: sentDate
            })

            // Update state locally immediately so changes are visible instantly
            setEditProjData(prev => ({
                ...prev,
                estimateFollowUps: updatedFollowUps,
                estimateStatus: newStatus,
                estimateSentDate: sentDate
            }))

            setSelectedProject(prev => prev ? {
                ...prev,
                estimateFollowUps: updatedFollowUps,
                estimateStatus: newStatus,
                estimateSentDate: sentDate
            } : prev)

            setProjects(prev => prev.map(p => p.id === selectedProject.id ? {
                ...p,
                estimateFollowUps: updatedFollowUps,
                estimateStatus: newStatus,
                estimateSentDate: sentDate
            } : p))

            setShowFollowUpForm(false)
            setNewFollowUp({
                channel: 'call',
                outcome: 'promised_review',
                date: getLocalDateTimeString(),
                notes: ''
            })

            // Background refresh to keep in sync
            getAllProjects().then(freshList => {
                setProjects(freshList)
                const freshProj = freshList.find(p => p.id === selectedProject.id)
                if (freshProj) {
                    setSelectedProject(freshProj)
                }
            }).catch(console.error)

            showToast(nextAttempt >= 3 ? 'Saved! Final (3rd) follow-up logged. Outreach marked as stopped.' : `Saved! Follow-up touch #${nextAttempt} recorded successfully.`, 'success')
        } catch (err) {
            console.error('Failed to log follow-up:', err)
            showToast('Failed to save follow-up.', 'error')
        } finally {
            setSavingFollowUp(false)
        }
    }

    const handleDeleteFollowUp = async (fuId) => {
        if (!selectedProject) return
        const currentFollowUps = editProjData.estimateFollowUps || []
        const updated = currentFollowUps
            .filter(f => f.id !== fuId)
            .map((f, idx) => ({ ...f, attempt: idx + 1 }))

        let newStatus = editProjData.estimateStatus
        if (updated.length === 0) {
            newStatus = editProjData.estimateApproved ? 'approved' : 'pending_review'
        } else if (updated.length < 3 && newStatus === 'max_reached_stopped') {
            newStatus = 'in_followup'
        }

        try {
            await updateProject(selectedProject.id, {
                estimateFollowUps: updated,
                estimateStatus: newStatus
            })
            setEditProjData(prev => ({
                ...prev,
                estimateFollowUps: updated,
                estimateStatus: newStatus
            }))
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) setSelectedProject(freshProj)
            if (editingFollowUpId === fuId) {
                setEditingFollowUpId(null)
            }
            showToast('Follow-up record removed.', 'success')
        } catch (err) {
            console.error('Delete follow-up error:', err)
            showToast('Failed to remove follow-up.', 'error')
        }
    }

    const startEditFollowUp = (fu) => {
        let formattedDate = ''
        if (fu.date) {
            try {
                const d = new Date(fu.date)
                d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
                formattedDate = d.toISOString().slice(0, 16)
            } catch {
                formattedDate = getLocalDateTimeString()
            }
        } else {
            formattedDate = getLocalDateTimeString()
        }

        setEditingFollowUpId(fu.id)
        setEditFollowUpData({
            channel: fu.channel || 'call',
            outcome: fu.outcome || 'promised_review',
            date: formattedDate,
            notes: fu.notes || ''
        })
    }

    const cancelEditFollowUp = () => {
        setEditingFollowUpId(null)
        setEditFollowUpData({ channel: 'call', outcome: 'promised_review', date: '', notes: '' })
    }

    const handleSaveEditFollowUp = async (fuId) => {
        if (!selectedProject || savingEditFollowUp) return
        setSavingEditFollowUp(true)

        const currentFollowUps = editProjData.estimateFollowUps || []
        const updatedFollowUps = currentFollowUps.map(fu => {
            if (fu.id === fuId) {
                return {
                    ...fu,
                    channel: editFollowUpData.channel || 'call',
                    outcome: editFollowUpData.outcome || 'promised_review',
                    date: editFollowUpData.date ? new Date(editFollowUpData.date).toISOString() : fu.date,
                    notes: (editFollowUpData.notes || '').trim()
                }
            }
            return fu
        })

        try {
            await updateProject(selectedProject.id, {
                estimateFollowUps: updatedFollowUps
            })

            setEditProjData(prev => ({
                ...prev,
                estimateFollowUps: updatedFollowUps
            }))

            setSelectedProject(prev => prev ? {
                ...prev,
                estimateFollowUps: updatedFollowUps
            } : prev)

            setProjects(prev => prev.map(p => p.id === selectedProject.id ? {
                ...p,
                estimateFollowUps: updatedFollowUps
            } : p))

            setEditingFollowUpId(null)
            showToast('Saved! Follow-up outreach record updated successfully.', 'success')

            getAllProjects().then(freshList => {
                setProjects(freshList)
                const freshProj = freshList.find(p => p.id === selectedProject.id)
                if (freshProj) {
                    setSelectedProject(freshProj)
                }
            }).catch(console.error)
        } catch (err) {
            console.error('Failed to update follow-up record:', err)
            showToast('Failed to save follow-up changes.', 'error')
        } finally {
            setSavingEditFollowUp(false)
        }
    }

    const handleQuickApproveEstimate = async () => {
        if (!selectedProject) return
        const nextStage = editProjData.status === 'estimate' ? 'fabric' : editProjData.status
        try {
            await updateProject(selectedProject.id, {
                estimateApproved: true,
                estimateStatus: 'approved',
                status: nextStage
            })
            setEditProjData(prev => ({
                ...prev,
                estimateApproved: true,
                estimateStatus: 'approved',
                status: nextStage
            }))
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) setSelectedProject(freshProj)
            showToast('Estimate marked as Approved by client! Project advanced.', 'success')
        } catch (err) {
            console.error('Approve estimate error:', err)
            showToast('Failed to approve estimate.', 'error')
        }
    }

    const handleMarkEstimateDeclined = async () => {
        if (!selectedProject) return
        try {
            await updateProject(selectedProject.id, {
                estimateApproved: false,
                estimateStatus: 'declined'
            })
            setEditProjData(prev => ({
                ...prev,
                estimateApproved: false,
                estimateStatus: 'declined'
            }))
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) setSelectedProject(freshProj)
            showToast('Estimate marked as declined / closed.', 'success')
        } catch (err) {
            console.error('Decline estimate error:', err)
            showToast('Failed to update status.', 'error')
        }
    }

    const handleReopenFollowUp = async () => {
        if (!selectedProject) return
        try {
            await updateProject(selectedProject.id, {
                estimateStatus: 'in_followup'
            })
            setEditProjData(prev => ({
                ...prev,
                estimateStatus: 'in_followup'
            }))
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) setSelectedProject(freshProj)
            showToast('Follow-up outreach reopened.', 'success')
        } catch (err) {
            console.error('Reopen error:', err)
            showToast('Failed to reopen follow-up.', 'error')
        }
    }

    const handleSendReply = async () => {
        if (!selectedProject || !replyInput.trim()) return
        setSendingReply(true)
        const message = {
            id: `msg-${Date.now()}`,
            sender: 'admin',
            body: replyInput.trim(),
            createdAt: new Date().toISOString(),
            readByClient: false,
            readByAdmin: true
        }

        const updatedMessages = (selectedProject.messages || []).map(msg =>
            msg.sender === 'client' ? { ...msg, readByAdmin: true } : msg
        )
        const finalMessages = [...updatedMessages, message]

        setSelectedProject(prev => prev ? { ...prev, messages: finalMessages } : prev)
        setReplyInput('')
        setProjects(prev => prev.map(p => p.id === selectedProject.id ? { ...p, messages: finalMessages } : p))

        try {
            await updateProjectMessages(selectedProject.id, finalMessages)
            await handleSelectProject(selectedProject.id)
            showToast('Reply sent successfully.', 'success')
        } catch (err) {
            console.error('Reply send error:', err)
            showToast('Could not send reply. Please try again.', 'error')
        } finally {
            setSendingReply(false)
        }
    }

    const [clearingChat, setClearingChat] = useState(false)

    const handleClearChat = async () => {
        if (!selectedProject) return
        if ((selectedProject.messages || []).length === 0) return
        if (!window.confirm('Are you sure you want to clear all conversation messages for this project?')) return

        setClearingChat(true)
        try {
            await clearProjectMessages(selectedProject.id)
            setSelectedProject(prev => prev ? { ...prev, messages: [] } : prev)
            setProjects(prev => prev.map(p => p.id === selectedProject.id ? { ...p, messages: [] } : p))
            showToast('Project conversation cleared successfully.', 'success')
        } catch (err) {
            console.error('Error clearing chat:', err)
            showToast('Failed to clear conversation history.', 'error')
        } finally {
            setClearingChat(false)
        }
    }

    React.useEffect(() => {
        if (!messagesListRef.current) return
        messagesListRef.current.scrollTop = messagesListRef.current.scrollHeight
    }, [selectedProject?.messages?.length])

    // Log offline manual payment
    const handleLogPayment = async (e) => {
        e.preventDefault()
        if (!selectedProject) return
        const amountNum = parseFloat(manualPayment.amount)
        if (isNaN(amountNum) || amountNum <= 0) {
            showToast('Please enter a valid amount.', 'error')
            return
        }
        if (!manualPaymentFile) {
            showToast('Please upload a payment receipt file.', 'error')
            return
        }

        setLoggingPayment(true)
        try {
            // Upload receipt file
            const path = `receipts/admin_${selectedProject.id}_${Date.now()}_${manualPaymentFile.name}`
            const receiptUrl = await uploadFile(path, manualPaymentFile)
            
            const paymentPayload = {
                projectId: selectedProject.id,
                amount: amountNum,
                reference: manualPaymentFile.name,
                receiptUrl: receiptUrl,
                status: 'success',
                paymentMethod: manualPayment.method,
                clientEmail: selectedProject.clientEmail || 'no-email@demargo.com',
                clientName: selectedProject.clientName,
                transactionId: `TXN_${Date.now()}`,
                paidAt: new Date().toISOString()
            }

            if (staffSession?.backendVerified) {
                await recordProjectPaymentViaWorkflow(selectedProject.id, paymentPayload)
            } else {
                await recordPayment(paymentPayload)
                await updateProjectPayment(selectedProject.id, amountNum)
            }

            const timestamp = new Date().toLocaleTimeString('en-GH')
            showToast(`Logged manual payment of GHS ${amountNum} successfully at ${timestamp}.`, 'success')
            setManualPaymentFile(null)

            // Refresh project view
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) {
                handleSelectProject(freshProj)
            }
        } catch (err) {
            console.error('Payment logging error:', err)
            showToast(err.message || 'Failed to log payment.', 'error')
        } finally {
            setLoggingPayment(false)
        }
    }

    const handlePdfUpload = async (e) => {
        const files = Array.from(e.target.files)
        if (files.length === 0 || !selectedProject) return
        
        if (files.length > 4) {
            showToast('You can select a maximum of 4 files at a go.', 'error')
            e.target.value = ''
            return
        }
        
        const currentUrls = editProjData.measurementPdfUrls || []
        if (currentUrls.length + files.length > 5) {
            showToast(`Adding ${files.length} files would exceed the maximum limit of 5 files (currently has ${currentUrls.length}).`, 'error')
            e.target.value = ''
            return
        }

        setUploadingPdf(true)
        try {
            const newUploadedFiles = []
            for (const file of files) {
                const path = `receipts/measurement_${selectedProject.id}_${Date.now()}_${Math.random().toString(36).substring(7)}_measurement.pdf`
                const downloadUrl = await uploadFile(path, file)
                newUploadedFiles.push({ name: file.name, url: downloadUrl })
            }
            
            const newUrls = [...currentUrls, ...newUploadedFiles]
            const latestUrl = newUrls[newUrls.length - 1]?.url || ''
            
            // Auto-save to the project document immediately
            await updateProject(selectedProject.id, {
                measurementPdfUrls: newUrls,
                measurementPdfUrl: latestUrl // legacy compatibility
            })
            
            setEditProjData(prev => ({ ...prev, measurementPdfUrls: newUrls }))
            setSelectedProject(prev => prev ? { ...prev, measurementPdfUrls: newUrls, measurementPdfUrl: latestUrl } : prev)
            setProjects(prev => prev.map(p => p.id === selectedProject.id ? { ...p, measurementPdfUrls: newUrls, measurementPdfUrl: latestUrl } : p))
            
            showToast(`${files.length} PDF(s) uploaded and saved successfully.`, 'success')
        } catch (err) {
            console.error('PDF upload error:', err.code, err.message, err)
            showToast(`Failed to upload: ${err.message || 'Unknown error'}`, 'error')
        } finally {
            setUploadingPdf(false)
            e.target.value = '' // Clear input so the change event triggers next time
        }
    }

    const handleDeleteMeasurementPdf = async (indexToDelete) => {
        if (!selectedProject) return
        try {
            const currentUrls = editProjData.measurementPdfUrls || []
            const newUrls = currentUrls.filter((_, idx) => idx !== indexToDelete)
            
            await updateProject(selectedProject.id, {
                measurementPdfUrls: newUrls,
                measurementPdfUrl: newUrls.length > 0 ? newUrls[0].url : '' // legacy compat
            })
            
            setEditProjData(prev => ({ ...prev, measurementPdfUrls: newUrls }))
            setSelectedProject(prev => prev ? { ...prev, measurementPdfUrls: newUrls, measurementPdfUrl: newUrls.length > 0 ? newUrls[0].url : '' } : prev)
            setProjects(prev => prev.map(p => p.id === selectedProject.id ? { ...p, measurementPdfUrls: newUrls, measurementPdfUrl: newUrls.length > 0 ? newUrls[0].url : '' } : p))
            
            showToast('Measurement file removed successfully.', 'success')
        } catch (err) {
            console.error('Error removing measurement file:', err)
            showToast('Failed to remove measurement file.', 'error')
        }
    }

    const handleEstimatePdfUpload = async (e) => {
        const files = Array.from(e.target.files)
        if (files.length === 0 || !selectedProject) return
        
        if (files.length > 4) {
            showToast('You can select a maximum of 4 files at a go.', 'error')
            e.target.value = ''
            return
        }
        
        const currentUrls = editProjData.estimatePdfUrls || []
        if (currentUrls.length + files.length > 5) {
            showToast(`Adding ${files.length} files would exceed the maximum limit of 5 files (currently has ${currentUrls.length}).`, 'error')
            e.target.value = ''
            return
        }

        setUploadingEstimatePdf(true)
        try {
            const newUploadedFiles = []
            for (const file of files) {
                const path = `receipts/estimate_${selectedProject.id}_${Date.now()}_${Math.random().toString(36).substring(7)}_estimate.pdf`
                const downloadUrl = await uploadFile(path, file)
                newUploadedFiles.push({ name: file.name, url: downloadUrl })
            }
            
            const newUrls = [...currentUrls, ...newUploadedFiles]
            const latestUrl = newUrls[newUrls.length - 1]?.url || ''
            
            // Auto-save to the project document immediately
            await updateProject(selectedProject.id, {
                estimatePdfUrls: newUrls,
                estimatePdfUrl: latestUrl // legacy compatibility
            })
            
            setEditProjData(prev => ({ ...prev, estimatePdfUrls: newUrls }))
            setSelectedProject(prev => prev ? { ...prev, estimatePdfUrls: newUrls, estimatePdfUrl: latestUrl } : prev)
            setProjects(prev => prev.map(p => p.id === selectedProject.id ? { ...p, estimatePdfUrls: newUrls, estimatePdfUrl: latestUrl } : p))
            
            showToast(`${files.length} Estimate PDF(s) uploaded and saved successfully.`, 'success')
        } catch (err) {
            console.error('Estimate PDF upload error:', err.code, err.message, err)
            showToast(`Failed to upload: ${err.message || 'Unknown error'}`, 'error')
        } finally {
            setUploadingEstimatePdf(false)
            e.target.value = '' // Clear input so the change event triggers next time
        }
    }

    const handleDeleteEstimatePdf = async (indexToDelete) => {
        if (!selectedProject) return
        try {
            const currentUrls = editProjData.estimatePdfUrls || []
            const newUrls = currentUrls.filter((_, idx) => idx !== indexToDelete)
            
            await updateProject(selectedProject.id, {
                estimatePdfUrls: newUrls,
                estimatePdfUrl: newUrls.length > 0 ? newUrls[0].url : '' // legacy compat
            })
            
            setEditProjData(prev => ({ ...prev, estimatePdfUrls: newUrls }))
            setSelectedProject(prev => prev ? { ...prev, estimatePdfUrls: newUrls, estimatePdfUrl: newUrls.length > 0 ? newUrls[0].url : '' } : prev)
            setProjects(prev => prev.map(p => p.id === selectedProject.id ? { ...p, estimatePdfUrls: newUrls, estimatePdfUrl: newUrls.length > 0 ? newUrls[0].url : '' } : p))
            
            showToast('Estimate file removed successfully.', 'success')
        } catch (err) {
            console.error('Error removing estimate file:', err)
            showToast('Failed to remove estimate file.', 'error')
        }
    }

    const handleVerifyPayment = async (projectId, paymentId, amount) => {
        try {
            if (staffSession?.backendVerified) {
                await approveProjectPaymentViaWorkflow(projectId, paymentId)
            } else {
                await approvePayment(projectId, paymentId, amount)
            }
            const timestamp = new Date().toLocaleTimeString('en-GH')
            showToast(`Approved and verified payment of GHS ${amount} successfully at ${timestamp}.`, 'success')
            // Refresh project view
            const freshList = await getAllProjects()
            setProjects(freshList)
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) {
                handleSelectProject(freshProj)
            }
        } catch (err) {
            console.error('Verify payment error:', err)
            showToast(err.message || 'Failed to verify and approve payment.', 'error')
        }
    }

    const handleDeletePayment = async (paymentId, amount, isApproved) => {
        if (!selectedProject) return
        const confirmMsg = isApproved 
            ? `Are you sure you want to delete this payment of GHS ${amount.toLocaleString()}? Since it is verified, it will be deducted from the client's paid balance.`
            : `Are you sure you want to delete this pending payment of GHS ${amount.toLocaleString()}?`
        
        if (!window.confirm(confirmMsg)) return

        try {
            if (staffSession?.backendVerified) {
                await deleteProjectPaymentViaWorkflow(selectedProject.id, paymentId)
            } else {
                await deletePayment(selectedProject.id, paymentId, amount, isApproved)
            }
            
            const freshList = await getAllProjects()
            setProjects(freshList)
            
            const updatedPayments = await getProjectPayments(selectedProject.id)
            setProjectPayments(updatedPayments)
            
            const freshProj = freshList.find(p => p.id === selectedProject.id)
            if (freshProj) {
                handleSelectProject(freshProj)
            }
            
            showToast('Payment record deleted successfully.', 'success')
        } catch (err) {
            console.error('Error deleting payment:', err)
            showToast(err.message || 'Failed to delete payment record.', 'error')
        }
    }

    // Delete project (non-blocking)
    const requestDeleteProject = (id, name) => {
        setDeleteConfirm({ show: true, id, name })
    }

    const confirmDeleteProject = async () => {
        const id = deleteConfirm.id
        setDeleting(true)
        try {
            await deleteProject(id)
            setDeleteConfirm({ show: false, id: null, name: '' })
            setSelectedProject(null)
            setMobileView('list')
            showToast('Project deleted successfully.', 'success')
            fetchData()
        } catch (err) {
            console.error('Delete error:', err)
            showToast('Failed to delete project.', 'error')
            setDeleteConfirm({ show: false, id: null, name: '' })
        } finally {
            setDeleting(false)
        }
    }

    // Dashboard calculations
    const activeProjects = projects.filter(p => p.status !== 'completed')
    const totalCollected = projects.reduce((acc, p) => acc + (p.amountPaid || 0), 0)
    const inSewingCount = projects.filter(p => p.status === 'production').length
    const awaitingEstimate = projects.filter(p => p.status === 'estimate').length

    // Estimate follow-up tracking statistics
    const estimateFollowUpStats = useMemo(() => {
        let pendingZero = 0
        let inFollowUp = 0
        let maxReachedStopped = 0
        let approved = 0

        projects.forEach(p => {
            const count = (p.estimateFollowUps || []).length
            const isApproved = p.estimateApproved || p.estimateStatus === 'approved'
            if (isApproved) {
                approved++
            } else if (p.estimateStatus === 'max_reached_stopped' || count >= 3) {
                maxReachedStopped++
            } else if (count > 0 || p.estimateStatus === 'in_followup') {
                inFollowUp++
            } else if (p.status === 'estimate' || p.estimateStatus === 'pending_review' || (p.estimatePdfUrls && p.estimatePdfUrls.length > 0)) {
                pendingZero++
            }
        })

        return { pendingZero, inFollowUp, maxReachedStopped, approved }
    }, [projects])
    
    // Projects with pending client payment submissions (from global payments array)
    const pendingClientPaymentProjectIds = new Set(
        payments.filter(pay => pay.status === 'pending' && pay.clientSubmitted === true).map(pay => pay.projectId)
    )
    
    // Ensure all projects have correct balance calculated
    const projectsWithCorrectBalance = useMemo(() => {
        return projects.map(p => ({
            ...p,
            balance: Math.max(0, (p.totalAmount || 0) - (p.amountPaid || 0))
        }))
    }, [projects])

    // Date utility for installation alerts
    const getLocalDateString = (d) => {
        const year = d.getFullYear()
        const month = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        return `${year}-${month}-${day}`
    }
    const todayStr = getLocalDateString(new Date())
    const tomorrowVal = new Date()
    tomorrowVal.setDate(tomorrowVal.getDate() + 1)
    const tomorrowStr = getLocalDateString(tomorrowVal)

    const isProjectDueSoon = (p) => {
        if (p.status === 'completed' || !p.installationDate) return false
        const pDateStr = p.installationDate.split('T')[0]
        return pDateStr === todayStr || pDateStr === tomorrowStr
    }

    const formatTime12Hour = (dateTimeStr) => {
        if (!dateTimeStr) return ''
        const parts = dateTimeStr.split('T')
        if (parts.length < 2) return ''
        const timeStr = parts[1] // "HH:mm"
        const timeParts = timeStr.split(':')
        const hourStr = timeParts[0]
        const minuteStr = timeParts[1] || '00'
        let hour = parseInt(hourStr, 10)
        if (isNaN(hour)) return ''
        const ampm = hour >= 12 ? 'PM' : 'AM'
        hour = hour % 12
        hour = hour ? hour : 12
        return `${hour}:${minuteStr} ${ampm}`
    }

    const formatDateOnly = (dateStr) => {
        if (!dateStr) return ''
        const datePart = dateStr.split('T')[0]
        const dateParts = datePart.split('-')
        if (dateParts.length !== 3) return datePart
        const [year, month, day] = dateParts
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        const monthName = months[parseInt(month, 10) - 1] || month
        return `${day} ${monthName} ${year}`
    }

    const isMeasurementUpcoming = (dateTimeStr) => {
        if (!dateTimeStr) return null
        const datePart = dateTimeStr.split('T')[0]
        if (datePart === todayStr) return 'today'
        if (datePart === tomorrowStr) return 'tomorrow'
        return null
    }

    // Filter and sort projects (upcoming installations pinned to the top)
    const sortedProjects = useMemo(() => {
        const filtered = projectsWithCorrectBalance.filter(p => {
            const matchesQuery = (p.clientName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                                 (p.clientPhone || '').includes(searchQuery) ||
                                 (p.projectTitle || '').toLowerCase().includes(searchQuery.toLowerCase())
            const matchesStatus = statusFilter === 'all' ? true : p.status === statusFilter

            let matchesEstimate = true
            const fuCount = (p.estimateFollowUps || []).length
            const isApproved = p.estimateApproved || p.estimateStatus === 'approved'
            if (estimateFilter === 'pending_0') {
                matchesEstimate = !isApproved && fuCount === 0 && (p.status === 'estimate' || p.estimateStatus === 'pending_review' || (p.estimatePdfUrls && p.estimatePdfUrls.length > 0))
            } else if (estimateFilter === 'active_1_2') {
                matchesEstimate = !isApproved && fuCount >= 1 && fuCount < 3 && p.estimateStatus !== 'max_reached_stopped'
            } else if (estimateFilter === 'stopped_3') {
                matchesEstimate = !isApproved && (fuCount >= 3 || p.estimateStatus === 'max_reached_stopped')
            } else if (estimateFilter === 'approved') {
                matchesEstimate = isApproved
            }

            return matchesQuery && matchesStatus && matchesEstimate
        })

        return [...filtered].sort((a, b) => {
            // 1. Check if installation is due soon (critical alerts)
            const aInstDue = isProjectDueSoon(a)
            const bInstDue = isProjectDueSoon(b)
            if (aInstDue && !bInstDue) return -1
            if (!aInstDue && bInstDue) return 1
            if (aInstDue && bInstDue) {
                return new Date(a.installationDate) - new Date(b.installationDate)
            }

            // 2. Sort by upcoming/due measurement dates (most due / earliest first)
            const aHasMeas = !!a.measurementDate
            const bHasMeas = !!b.measurementDate
            
            if (aHasMeas && bHasMeas) {
                const nowMs = Date.now()
                const aTime = new Date(a.measurementDate).getTime()
                const bTime = new Date(b.measurementDate).getTime()
                
                const aIsFuture = aTime >= nowMs
                const bIsFuture = bTime >= nowMs
                
                if (aIsFuture && !bIsFuture) return -1
                if (!aIsFuture && bIsFuture) return 1
                
                if (aIsFuture && bIsFuture) {
                    return aTime - bTime // Earliest future date first (due soonest)
                }
                
                return bTime - aTime // Past dates (most recent first)
            }
            
            if (aHasMeas && !bHasMeas) return -1
            if (!aHasMeas && bHasMeas) return 1
            
            // 3. Fallback to creation date (newest first)
            const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0
            const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0
            return bCreated - aCreated
        })
    }, [projectsWithCorrectBalance, searchQuery, statusFilter, estimateFilter])

    const itemsPerPage = 10
    const totalItems = sortedProjects.length
    const totalPages = Math.ceil(totalItems / itemsPerPage) || 1
    const activePage = Math.min(currentPage, totalPages)
    const paginatedProjects = sortedProjects.slice(
        (activePage - 1) * itemsPerPage,
        activePage * itemsPerPage
    )

    // Export customer demographics to Excel
    const handleExportDemographics = (scopeOverride) => {
        const targetScope = scopeOverride || exportScope
        setExporting(true)
        try {
            const dataToExport = targetScope === 'filtered' ? sortedProjects : projectsWithCorrectBalance
            if (!dataToExport || dataToExport.length === 0) {
                showToast('No customer records available to export for this selection.', 'error')
                return
            }

            const filterLabel = targetScope === 'filtered'
                ? (statusFilter !== 'all' ? `Stage_${statusFilter}` : 'Filtered_Selection')
                : 'All_Onboarded_Customers'

            const result = downloadCustomerDemographicsExcel(dataToExport, {
                filterLabel,
                exportScope: targetScope
            })

            showToast(`Exported ${result.totalCustomers} customer demographic records to Excel!`, 'success')
            setShowExportModal(false)
        } catch (err) {
            console.error('Demographics export error:', err)
            showToast(err.message || 'Failed to export customer demographics.', 'error')
        } finally {
            setExporting(false)
        }
    }

    if (loading) {
        return (
            <div className="min-h-screen bg-black flex flex-col items-center justify-center gap-6 select-none">
                <div className="relative">
                    <img 
                        src="/assets/Demargo Logo.jpg" 
                        alt="Demargo Logo" 
                        className="w-32 h-32 object-contain shadow-2xl admin-loader-logo animate-pulse"
                    />
                </div>
                <div className="flex flex-col items-center gap-3">
                    <div className="w-10 h-10 border-4 border-transparent border-t-[#ff7a00] admin-loader-spinner animate-spin"></div>
                    <span className="text-xs uppercase tracking-widest text-slate-400 font-bold animate-pulse">
                        Loading Database...
                    </span>
                </div>
            </div>
        )
    }

    // 1. LOGIN SCREEN (Shared Admin Passcode)
    if (!isAuthenticated) {
        return (
                <main className="admin-panel min-h-screen text-black flex items-center justify-center px-4">
                <Helmet>
                    <title>Admin Gateway • Demargo</title>
                </Helmet>
                <div className="max-w-md w-full bg-slate-900 border border-slate-800 p-8 shadow-2xl relative overflow-hidden">
                    <div className="absolute top-0 left-0 w-2 h-full bg-demargo-orange" />
                    <div className="text-center mb-6">
                        <h1 className="text-2xl font-bold tracking-wider text-white uppercase">Demargo Admin</h1>
                        <p className="text-xs text-slate-500 mt-1">Enter the shared admin login code to continue.</p>
                    </div>

                    <form onSubmit={handleLogin} className="space-y-4">
                        <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Login Code / Password</label>
                            <div className="relative">
                                <input
                                    type={showPass ? "text" : "password"}
                                    required
                                    value={passcodeInput}
                                    onChange={(e) => setPasscodeInput(e.target.value)}
                                    placeholder="Enter admin login code"
                                    className="w-full px-4 py-3 bg-slate-950 border border-slate-800 text-white placeholder-slate-700 focus:outline-none focus:border-demargo-orange"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPass(!showPass)}
                                    className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400"
                                >
                                    {showPass ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                                </button>
                            </div>
                        </div>
                        {authError && (
                            <p className="allow-custom-colors text-xs text-red-600 bg-red-50 border border-red-200 p-2.5 font-semibold">{authError}</p>
                        )}
                        <button
                            type="submit"
                            disabled={loggingIn}
                            className="allow-custom-colors w-full py-3 bg-demargo-orange text-white font-bold hover:opacity-90 transition-opacity uppercase tracking-widest text-xs disabled:opacity-50 cursor-pointer"
                        >
                            {loggingIn ? 'Authorizing Access...' : 'Authorize Access'}
                        </button>
                        <p className="text-center text-[11px] text-slate-500">
                            Admin activity will be recorded as Shared Admin.
                        </p>
                        <p className="text-center text-xs text-slate-300">
                            Company Director?{' '}
                            <Link to="/admin/project-payments" className="font-semibold text-demargo-orange underline hover:opacity-80">
                                Sign in to Project Payments & Final Approvals
                            </Link>
                        </p>
                    </form>
                </div>
            </main>
        )
    }

    const isDirectorUser = staffSession?.role === ROLES.DIRECTOR
    const awaitingDirectorCount = projectsWithCorrectBalance.filter(p =>
        evaluateCompletionEligibility(p, computeProjectFinancials(p)).readyForDirector
    ).length
    const finishedOutstandingCount = projectsWithCorrectBalance.filter(p => {
        const fin = computeProjectFinancials(p)
        return p.installationCompleted === true && fin.outstandingBalance > 0 && p.status !== 'completed'
    }).length

    // 2. MAIN ADMIN DASHBOARD
    return (
            <main className="admin-panel min-h-screen text-black py-12 px-4 md:px-8">
            <Helmet>
                <title>Admin Dashboard • Demargo Interior</title>
            </Helmet>

            <div className="max-w-7xl mx-auto space-y-8">
                {/* Admin Header */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-850 pb-6">
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-2xl font-black text-white uppercase tracking-wider">Demargo Admin Panel</h1>
                            <span className={`allow-custom-colors px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full border ${
                                isDirectorUser
                                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                                    : 'bg-slate-100 text-slate-800 border-slate-300'
                            }`}>
                                {isDirectorUser ? 'Company Director' : (staffSession?.role || 'Administrator')}
                            </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                            Signed in as <strong className="font-semibold">{staffSession?.email || staffSession?.name}</strong> • Secure Cloud DB Mode
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {isDirectorUser && (
                            <Link
                                to="/admin/project-payments"
                                className="allow-custom-colors px-4 py-2 bg-demargo-orange hover:opacity-90 text-white transition text-xs font-extrabold uppercase tracking-wider flex items-center gap-2 rounded shadow-sm"
                            >
                                <span>Project Payments & Final Approvals</span>
                                {awaitingDirectorCount > 0 && (
                                    <span className="px-2 py-0.5 bg-black text-demargo-orange text-[10px] font-black rounded-full">
                                        {awaitingDirectorCount}
                                    </span>
                                )}
                            </Link>
                        )}
                        <a
                            href="#client-analytics"
                            className="px-3.5 py-2 border border-demargo-orange/40 text-demargo-orange hover:bg-slate-900/60 transition text-xs font-semibold"
                        >
                            Client Analytics
                        </a>
                        <button
                            onClick={() => setShowExportModal(true)}
                            className="px-3.5 py-2 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100/90 text-emerald-900 transition text-xs font-semibold flex items-center gap-2 dem-rounded-lg shadow-2xs"
                            title="Download Customer Demographics in Excel format (.xlsx)"
                        >
                            <svg className="w-4 h-4 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                            <span className="font-semibold text-emerald-900">Export Demographics (Excel)</span>
                        </button>
                        <button
                            onClick={async () => {
                                showToast('Refreshing data...', 'success')
                                await fetchData()
                                if (selectedProject) {
                                    await handleSelectProject(selectedProject.id)
                                }
                            }}
                            className="px-4 py-2 border border-demargo-orange/40 hover:bg-slate-900/60 transition text-xs font-bold text-demargo-orange hover:text-white flex items-center gap-1.5 rounded"
                        >
                            <span>↻</span> Refresh Updates
                        </button>
                        <button
                            onClick={handleLogout}
                            className="px-4 py-2 border border-slate-850 hover:bg-slate-900 transition text-xs font-bold text-slate-400 hover:text-white rounded"
                        >
                            [ LOGOUT SYSTEM ]
                        </button>
                    </div>
                </div>

                {/* Notification Alerts: Unread Client Messages and Pending Payments */}
                {(() => {
                    const unreadProjects = projects.filter(p =>
                        (p.messages || []).some(m => m.sender === 'client' && !m.readByAdmin)
                    )
                    const pendingPaymentProjects = projects.filter(p =>
                        pendingClientPaymentProjectIds.has(p.id)
                    )
                    const dueInstallations = projects.filter(p => isProjectDueSoon(p))

                    if (unreadProjects.length === 0 && pendingPaymentProjects.length === 0 && dueInstallations.length === 0 && (!isDirectorUser || (awaitingDirectorCount === 0 && finishedOutstandingCount === 0))) return null
                    return (
                        <div className="space-y-2">
                            {isDirectorUser && (awaitingDirectorCount > 0 || finishedOutstandingCount > 0) && (
                                <div className="allow-custom-colors border border-amber-400 bg-amber-50 px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="text-xs text-amber-950 font-semibold">
                                        <span className="font-black uppercase tracking-wider text-amber-800 mr-2">Director Financial Queue:</span>
                                        {awaitingDirectorCount > 0 && (
                                            <span className="mr-3">
                                                <strong>{awaitingDirectorCount}</strong> project{awaitingDirectorCount > 1 ? 's' : ''} awaiting your final completion approval
                                            </span>
                                        )}
                                        {finishedOutstandingCount > 0 && (
                                            <span>
                                                <strong>{finishedOutstandingCount}</strong> finished installation{finishedOutstandingCount > 1 ? 's' : ''} with outstanding balance
                                            </span>
                                        )}
                                    </div>
                                    <Link
                                        to="/admin/project-payments"
                                        className="allow-custom-colors px-3 py-1.5 bg-black text-demargo-orange text-[11px] font-black uppercase tracking-wider rounded shrink-0"
                                    >
                                        Open Director Approvals →
                                    </Link>
                                </div>
                            )}
                            {dueInstallations.length > 0 && (
                                <div className="border border-red-600/30 bg-red-950/20 px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                                    <div className="flex items-center gap-2 text-red-400 text-xs font-bold uppercase tracking-wider">
                                        <span className="inline-flex h-2 w-2 rounded-full bg-red-500 animate-ping" />
                                        ⚠️ Urgent Installations Due ({dueInstallations.length})
                                    </div>
                                    <div className="flex flex-wrap gap-2 flex-1">
                                        {dueInstallations.map(p => {
                                            const isToday = p.installationDate.split('T')[0] === todayStr
                                            const timeFormatted = formatTime12Hour(p.installationDate)
                                            const formattedTime = timeFormatted ? ` at ${timeFormatted}` : ''
                                            return (
                                                <button
                                                    key={p.id}
                                                    onClick={() => handleSelectProject(p)}
                                                    className="text-[11px] px-2 py-1 bg-red-900/30 text-red-300 border border-red-800/40 hover:bg-red-900/60 transition font-bold uppercase tracking-wide flex items-center gap-1.5"
                                                >
                                                    <span>{p.clientName} ({isToday ? 'TODAY' : 'TOMORROW'}{formattedTime})</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}
                            {unreadProjects.length > 0 && (
                                <div className="border border-yellow-600/30 bg-yellow-950/20 px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                                    <div className="flex items-center gap-2 text-yellow-400 text-xs font-bold uppercase tracking-wider">
                                        <span className="inline-flex h-2 w-2 rounded-full bg-yellow-400 animate-ping" />
                                        Unread Client Messages ({unreadProjects.length})
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {unreadProjects.map(p => (
                                            <button
                                                key={p.id}
                                                onClick={() => handleSelectProject(p)}
                                                className="text-[11px] px-2 py-1 bg-yellow-900/30 text-yellow-300 border border-yellow-800/40 hover:bg-yellow-900/60 transition font-medium"
                                            >
                                                {p.clientName || p.projectTitle || p.id}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {pendingPaymentProjects.length > 0 && (
                                <div className="border border-orange-600/30 bg-orange-950/20 px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                                    <div className="flex items-center gap-2 text-orange-400 text-xs font-bold uppercase tracking-wider">
                                        <span className="inline-flex h-2 w-2 rounded-full bg-orange-400 animate-ping" />
                                        Pending Payment Proofs ({pendingPaymentProjects.length})
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {pendingPaymentProjects.map(p => (
                                            <button
                                                key={p.id}
                                                onClick={() => handleSelectProject(p)}
                                                className="text-[11px] px-2 py-1 bg-orange-900/30 text-orange-300 border border-orange-800/40 hover:bg-orange-900/60 transition font-medium"
                                            >
                                                {p.clientName || p.projectTitle || p.id}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )
                })()}

                {/* Metric Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
                    <div className="bg-slate-900 border border-slate-850 p-4 rounded-3xl shadow-sm">
                        <span className="text-[10px] text-slate-500 uppercase block">Total Database Entries</span>
                        <span className="text-2xl font-black text-white block mt-1">{projects.length}</span>
                    </div>
                    <div className="bg-slate-900 border border-slate-850 p-4 rounded-3xl shadow-sm">
                        <span className="text-[10px] text-slate-500 uppercase block">Active Projects</span>
                        <span className="text-2xl font-black text-demargo-orange block mt-1">{activeProjects.length}</span>
                    </div>
                    <div className="bg-slate-900 border border-slate-850 p-4">
                        <span className="text-[10px] text-slate-500 uppercase block">Awaiting Estimate Review</span>
                        <span className="text-2xl font-black text-yellow-500 block mt-1">{awaitingEstimate}</span>
                    </div>
                    <div className="bg-slate-900 border border-slate-850 p-4">
                        <span className="text-[10px] text-slate-500 uppercase block">In Sewing (Tailoring)</span>
                        <span className="text-2xl font-black text-demargo-orange block mt-1">{inSewingCount}</span>
                    </div>
                    <div className="bg-slate-900 border border-slate-850 p-4 rounded-3xl shadow-sm sm:col-span-2 md:col-span-1">
                        <span className="text-[10px] text-slate-500 uppercase block">Total Payments Logged</span>
                        <span className="text-xl font-black text-green-500 block mt-1">GHS {totalCollected.toLocaleString('en-GH')}</span>
                    </div>
                </div>

                {/* Primary Workspace: Projects List and Project Details */}
                <div className="grid lg:grid-cols-12 gap-8">
                    {/* Left Column: Projects Table (7 Cols) */}
                    <div className={`${mobileView === 'details' ? 'hidden' : 'block'} lg:block lg:col-span-7 bg-slate-900 border border-slate-850 p-6 space-y-6 rounded-3xl shadow-2xl max-w-full overflow-hidden`}>
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                            <h2 className="font-extrabold text-white text-md uppercase tracking-wider">Project Records Directory</h2>
                            <div className="flex flex-wrap items-center gap-2">
                                <a
                                    href="#client-analytics"
                                    className="client-analytics-jump inline-flex items-center gap-1 px-3.5 py-2 border font-bold text-xs transition rounded"
                                >
                                    <span>View Client Analytics</span>
                                    <span aria-hidden="true">↓</span>
                                </a>
                                <button
                                    onClick={() => setShowExportModal(true)}
                                    className="px-3.5 py-2 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold text-xs transition flex items-center gap-1.5 dem-rounded-lg shadow-2xs"
                                    title="Export customer demographics to Excel (.xlsx)"
                                >
                                    <svg className="w-4 h-4 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                    </svg>
                                    <span className="font-semibold text-emerald-900">Download Excel</span>
                                </button>
                                <button
                                    onClick={() => setShowCreateModal(true)}
                                    className="px-4 py-2 bg-demargo-orange hover:opacity-90 text-white font-bold text-xs transition uppercase rounded"
                                >
                                    + Create Project Entry
                                </button>
                            </div>
                        </div>

                        {/* Search and Filters */}
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            <input
                                type="text"
                                placeholder="Search by name, phone, title..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="sm:col-span-2 bg-slate-950 border border-slate-800 text-white placeholder-slate-700 px-3 py-2 text-xs focus:outline-none focus:border-demargo-orange"
                            />
                            <select
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(e.target.value)}
                                className="bg-slate-950 border border-slate-800 text-white px-3 py-2 text-xs focus:outline-none focus:border-demargo-orange"
                            >
                                <option value="all">All Stages</option>
                                {STAGES.map(s => (
                                    <option key={s.key} value={s.key}>{s.label}</option>
                                ))}
                            </select>
                            <select
                                value={estimateFilter}
                                onChange={(e) => setEstimateFilter(e.target.value)}
                                className="bg-slate-950 border border-amber-500/40 text-amber-300 font-semibold px-3 py-2 text-xs focus:outline-none focus:border-demargo-orange"
                            >
                                <option value="all">All Estimate Outreach</option>
                                <option value="pending_0">⏳ Pending 0 Follow-ups ({estimateFollowUpStats.pendingZero})</option>
                                <option value="active_1_2">📞 In Outreach 1-2 Touches ({estimateFollowUpStats.inFollowUp})</option>
                                <option value="stopped_3">⛔ 3/3 Limit Reached / Halted ({estimateFollowUpStats.maxReachedStopped})</option>
                                <option value="approved">✓ Estimate Approved ({estimateFollowUpStats.approved})</option>
                            </select>
                        </div>

                        {/* Quick Filter Status Pills */}
                        <div className="flex flex-wrap items-center gap-2 pt-1 pb-1 border-b border-slate-850/60 text-[11px] allow-custom-colors">
                            <span className="text-slate-600 font-bold uppercase text-[10px] tracking-wide">Filter Outreach:</span>
                            <button
                                type="button"
                                onClick={() => setEstimateFilter('all')}
                                className={`allow-custom-colors px-3 py-1 rounded-md text-[11px] font-black uppercase transition cursor-pointer ${
                                    estimateFilter === 'all'
                                        ? 'pill-all-active'
                                        : 'pill-all-inactive'
                                }`}
                            >
                                All ({projects.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setEstimateFilter('pending_0')}
                                className={`allow-custom-colors px-3 py-1 rounded-md text-[11px] font-black uppercase transition cursor-pointer ${
                                    estimateFilter === 'pending_0'
                                        ? 'pill-pending-active'
                                        : 'pill-pending-inactive'
                                }`}
                            >
                                ⏳ Pending (0) [{estimateFollowUpStats.pendingZero}]
                            </button>
                            <button
                                type="button"
                                onClick={() => setEstimateFilter('active_1_2')}
                                className={`allow-custom-colors px-3 py-1 rounded-md text-[11px] font-black uppercase transition cursor-pointer ${
                                    estimateFilter === 'active_1_2'
                                        ? 'pill-active-active'
                                        : 'pill-active-inactive'
                                }`}
                            >
                                📞 In Progress (1-2) [{estimateFollowUpStats.inFollowUp}]
                            </button>
                            <button
                                type="button"
                                onClick={() => setEstimateFilter('stopped_3')}
                                className={`allow-custom-colors px-3 py-1 rounded-md text-[11px] font-black uppercase transition cursor-pointer ${
                                    estimateFilter === 'stopped_3'
                                        ? 'pill-stopped-active'
                                        : 'pill-stopped-inactive'
                                }`}
                            >
                                ⛔ 3/3 Halted [{estimateFollowUpStats.maxReachedStopped}]
                            </button>
                            <button
                                type="button"
                                onClick={() => setEstimateFilter('approved')}
                                className={`allow-custom-colors px-3 py-1 rounded-md text-[11px] font-black uppercase transition cursor-pointer ${
                                    estimateFilter === 'approved'
                                        ? 'pill-approved-active'
                                        : 'pill-approved-inactive'
                                }`}
                            >
                                ✓ Approved [{estimateFollowUpStats.approved}]
                            </button>
                        </div>

                        {/* Projects Table */}
                        <div className="overflow-x-auto w-full" style={{ WebkitOverflowScrolling: 'touch' }}>
                            <table className="w-full text-left border-collapse text-xs min-w-[840px] lg:min-w-0">
                                <thead>
                                    <tr className="border-b border-slate-800 text-slate-500 uppercase tracking-wider">
                                        <th className="py-3 px-2">Client Details</th>
                                        <th className="py-3 px-2">Project</th>
                                        <th className="py-3 px-2">Status</th>
                                        <th className="py-3 px-2">Measurement</th>
                                        <th className="py-3 px-2 text-right">Payments</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-850">
                                    {totalItems === 0 ? (
                                        <tr>
                                            <td colSpan="5" className="py-8 text-center text-slate-500 italic">No records found matching filters.</td>
                                        </tr>
                                    ) : (
                                        paginatedProjects.map(p => {
                                            const isDue = isProjectDueSoon(p)
                                            return (
                                                <tr
                                                    key={p.id}
                                                    onClick={() => handleSelectProject(p)}
                                                    className={`cursor-pointer hover:bg-slate-850 transition ${
                                                        selectedProject?.id === p.id 
                                                            ? 'bg-slate-850/60 border-l-2 border-l-demargo-orange' 
                                                            : isDue 
                                                                ? 'bg-red-950/15 border-l-2 border-l-red-500' 
                                                                : ''
                                                    }`}
                                                >
                                                    <td className="py-3 px-2">
                                                        <div className="flex items-center gap-1.5">
                                                            <div className="font-bold text-white">{p.clientName}</div>
                                                            {isDue && (
                                                                <span className="animate-pulse inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
                                                            )}
                                                        </div>
                                                        <div className="text-[10px] text-slate-500 mt-0.5">{p.clientPhone}</div>
                                                        {isDue && (
                                                            <div className="mt-1">
                                                                <span className="inline-flex items-center gap-0.5 px-1 py-0.2 bg-red-500/10 border border-red-500/20 text-red-400 text-[8px] font-extrabold uppercase tracking-wider rounded">
                                                                    🔔 INSTALLATION: {p.installationDate.split('T')[0] === todayStr ? 'TODAY' : 'TOMORROW'} {formatTime12Hour(p.installationDate)}
                                                                </span>
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-2 max-w-[220px] min-w-0 break-words">
                                                        <div className="font-semibold text-slate-200 break-words">{p.projectTitle}</div>
                                                        <div className="text-[10px] text-slate-500 mt-0.5 break-words">{p.serviceAddress}</div>
                                                    </td>
                                                    <td className="py-3 px-2">
                                                        <div>
                                                            <span className={`px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider border ${
                                                                p.status === 'completed' ? 'bg-green-500/10 border-green-500/20 text-green-500' :
                                                                p.status === 'production' ? 'bg-orange-500/10 border-orange-500/20 text-demargo-orange' :
                                                                p.status === 'estimate' ? 'bg-yellow-500/10 border-yellow-500/20 text-yellow-500' :
                                                                p.status === 'correction' ? 'bg-red-500/10 border-red-500/20 text-red-400' :
                                                                'bg-slate-800 border-slate-700 text-slate-400'
                                                            }`}>
                                                                {STAGES.find(s => s.key === p.status)?.label || p.status}
                                                            </span>
                                                        </div>
                                                        {(() => {
                                                            const fuList = p.estimateFollowUps || []
                                                            const isApproved = p.estimateApproved || p.estimateStatus === 'approved'
                                                            if (isApproved) {
                                                                return (
                                                                    <div className="mt-1">
                                                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[8px] font-bold rounded">
                                                                            ✓ Approved
                                                                        </span>
                                                                    </div>
                                                                )
                                                            }
                                                            if (p.estimateStatus === 'max_reached_stopped' || fuList.length >= 3) {
                                                                return (
                                                                    <div className="mt-1">
                                                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[8px] font-extrabold rounded" title="Policy: Max 3 follow-ups reached. Outreach halted.">
                                                                            ⛔ 3/3 Halted
                                                                        </span>
                                                                    </div>
                                                                )
                                                            }
                                                            if (fuList.length > 0 || p.estimateStatus === 'in_followup') {
                                                                return (
                                                                    <div className="mt-1">
                                                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[8px] font-bold rounded">
                                                                            📞 {fuList.length}/3 Touches
                                                                        </span>
                                                                    </div>
                                                                )
                                                            }
                                                            if (p.status === 'estimate' || p.estimateStatus === 'pending_review' || (p.estimatePdfUrls && p.estimatePdfUrls.length > 0)) {
                                                                return (
                                                                    <div className="mt-1">
                                                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-slate-800 border border-slate-700 text-slate-400 text-[8px] font-medium rounded">
                                                                            ⏳ 0/3 Touches
                                                                        </span>
                                                                    </div>
                                                                )
                                                            }
                                                            return null
                                                        })()}
                                                    </td>
                                                    <td className="py-3 px-2">
                                                        {p.measurementDate ? (
                                                            <div>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="font-semibold text-slate-200">
                                                                        {formatDateOnly(p.measurementDate)}
                                                                    </span>
                                                                    {(() => {
                                                                        const upcoming = isMeasurementUpcoming(p.measurementDate)
                                                                        if (upcoming === 'today') {
                                                                            return (
                                                                                <span className="px-1.5 py-0.2 bg-red-500/10 border border-red-500/20 text-red-400 text-[8px] font-extrabold uppercase rounded animate-pulse">
                                                                                    Today
                                                                                </span>
                                                                            )
                                                                        }
                                                                        if (upcoming === 'tomorrow') {
                                                                            return (
                                                                                <span className="px-1.5 py-0.2 bg-yellow-500/10 border border-yellow-500/20 text-yellow-400 text-[8px] font-extrabold uppercase rounded">
                                                                                    Tomorrow
                                                                                </span>
                                                                            )
                                                                        }
                                                                        return null
                                                                    })()}
                                                                </div>
                                                                <div className="text-[10px] text-slate-500 mt-0.5">
                                                                    {formatTime12Hour(p.measurementDate)}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            p.status !== 'measurement' ? (
                                                                <span className="text-emerald-500/80 font-semibold text-[9px] uppercase tracking-wider bg-emerald-500/5 border border-emerald-500/10 px-1.5 py-0.5 rounded">Measurement Taken</span>
                                                            ) : (
                                                                <span className="text-slate-600 italic text-[11px]">Not scheduled</span>
                                                            )
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-2 text-right">
                                                        <div className="font-bold text-slate-200">GHS {p.amountPaid.toLocaleString('en-GH')}</div>
                                                        <div className="text-[10px] text-slate-500 mt-0.5">Bal: GHS {p.balance.toLocaleString('en-GH')}</div>
                                                    </td>
                                                </tr>
                                            )
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {/* Pagination Controls */}
                        {totalItems > 0 && totalPages > 1 && (
                            <div className="flex flex-col sm:flex-row justify-between items-center gap-4 pt-4 border-t border-slate-850">
                                <div className="text-xs text-slate-500 font-medium">
                                    Showing <span className="font-bold">{(activePage - 1) * itemsPerPage + 1}</span> to{' '}
                                    <span className="font-bold">{Math.min(activePage * itemsPerPage, totalItems)}</span> of{' '}
                                    <span className="font-bold">{totalItems}</span> projects
                                </div>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                                        disabled={activePage === 1}
                                        className="px-3 py-1.5 border border-slate-800 rounded hover:bg-slate-800 transition text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        Prev
                                    </button>
                                    {(() => {
                                        const delta = 2;
                                        const range = [];
                                        const rangeWithDots = [];
                                        let l;

                                        for (let i = 1; i <= totalPages; i++) {
                                            if (
                                                i === 1 ||
                                                i === totalPages ||
                                                (i >= activePage - delta && i <= activePage + delta)
                                            ) {
                                                range.push(i);
                                            }
                                        }

                                        for (let i = 0; i < range.length; i++) {
                                            if (l !== undefined && range[i] - l > 1) {
                                                rangeWithDots.push('...' + range[i]);
                                            }
                                            rangeWithDots.push(range[i]);
                                            l = range[i];
                                        }

                                        return rangeWithDots.map((page, idx) => {
                                            if (typeof page === 'string') {
                                                const pageNum = parseInt(page.replace('...', ''), 10);
                                                return (
                                                    <button
                                                        key={`dots-${idx}`}
                                                        type="button"
                                                        onClick={() => setCurrentPage(pageNum)}
                                                        className="px-2 py-1.5 text-xs text-slate-500 font-semibold select-none"
                                                        title={`Go to page ${pageNum}`}
                                                    >
                                                        …
                                                    </button>
                                                );
                                            }
                                            return (
                                                <button
                                                    key={page}
                                                    type="button"
                                                    onClick={() => setCurrentPage(page)}
                                                    className={`px-3 py-1.5 border text-xs font-semibold rounded transition ${
                                                        activePage === page
                                                            ? 'bg-demargo-orange border-demargo-orange text-white font-bold'
                                                            : 'border-slate-800 hover:bg-slate-800'
                                                    }`}
                                                >
                                                    {page}
                                                </button>
                                            );
                                        });
                                    })()}
                                    <button
                                        type="button"
                                        onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                                        disabled={activePage === totalPages}
                                        className="px-3 py-1.5 border border-slate-800 rounded hover:bg-slate-800 transition text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Right Column: Manage Details Panel (5 Cols) */}
                    <div ref={selectedProjectRef} className={`${mobileView === 'list' ? 'hidden' : 'block'} lg:block lg:col-span-5 bg-slate-900 border border-slate-850 p-6 space-y-6 rounded-3xl shadow-2xl max-w-full overflow-hidden`}>
                        {!selectedProject ? (
                            <div className="min-h-[18rem] sm:h-96 flex flex-col justify-center items-center text-center p-6 border border-dashed border-slate-800 text-slate-500">
                                <span className="text-2xl block mb-2">📋</span>
                                <h3 className="font-bold text-white uppercase text-xs tracking-wider">No Project Selected</h3>
                                <p className="text-[11px] text-slate-500 mt-1 max-w-[220px]">Click a row in the project records directory to manage stages, set measurements, fabrics and log manual payments.</p>
                            </div>
                        ) : (() => {
                            const selectedFin = computeProjectFinancials(selectedProject, projectPayments)
                            const selectedElig = evaluateCompletionEligibility(selectedProject, selectedFin)
                            const selectedLocked = isProjectCompletionLocked(selectedProject)

                            return (
                            <div className="space-y-6">
                                <div className="lg:hidden">
                                    <button
                                        type="button"
                                        onClick={() => setMobileView('list')}
                                        className="inline-flex items-center gap-2 px-4 py-2 bg-slate-950 border border-slate-850 hover:bg-slate-800 transition text-xs font-bold uppercase tracking-wider rounded-xl mb-2"
                                    >
                                        <span>←</span> Back to List
                                    </button>
                                </div>

                                {selectedLocked && (
                                    <div className="allow-custom-colors p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-[11px] text-emerald-950 font-semibold">
                                        <span className="font-black uppercase tracking-wider text-emerald-800 block">Officially Completed & Locked</span>
                                        Approved by {selectedProject.approvedBy?.name || selectedProject.approvedBy?.email || 'Director'}
                                        {selectedProject.approvedAt ? ` on ${new Date(selectedProject.approvedAt).toLocaleString('en-GH')}` : ''}. Protected operational and financial fields cannot be modified unless reopened by the Director.
                                    </div>
                                )}

                                <div className="flex justify-between items-start border-b border-slate-850 pb-4">
                                    <div>
                                        <span className="text-[10px] text-slate-500 uppercase">Selected Project</span>
                                        <h3 className="text-base font-bold text-white mt-0.5">{selectedProject.clientName}</h3>
                                        <p className="text-[10px] text-slate-400 mt-0.5">{selectedProject.projectTitle}</p>
                                        {selectedElig.internalBadge && (
                                            <span className={`allow-custom-colors inline-block mt-2 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider rounded border ${
                                                selectedElig.internalBadge.tone === 'green'
                                                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                                    : selectedElig.internalBadge.tone === 'amber'
                                                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                                                    : selectedElig.internalBadge.tone === 'red'
                                                    ? 'bg-red-100 text-red-900 border-red-300'
                                                    : 'bg-orange-100 text-orange-900 border-orange-300'
                                            }`}>
                                                {selectedElig.internalBadge.label}
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-right">
                                        <div className="text-[10px] text-slate-500 uppercase">Payment Status</div>
                                        <div className="text-lg font-bold text-white mt-1">{formatGHS(selectedFin.totalAmountReceived)}</div>
                                        <div className="text-[10px] text-slate-400">of {formatGHS(selectedFin.approvedProjectValue)}</div>
                                        <div className={`allow-custom-colors text-xs font-bold mt-1 ${selectedFin.outstandingBalance > 0 ? 'text-orange-600' : 'text-emerald-700'}`}>
                                            Balance: {formatGHS(selectedFin.outstandingBalance)}
                                        </div>
                                        {selectedFin.outstandingBalance > 0 && selectedProject.status !== 'completed' && (
                                            <button
                                                type="button"
                                                onClick={handleOpenReminderModal}
                                                className="allow-custom-colors mt-2 px-2.5 py-1 bg-black hover:bg-slate-800 text-demargo-orange text-[10px] font-black uppercase tracking-wider rounded transition cursor-pointer"
                                            >
                                                Send Payment Reminder
                                            </button>
                                        )}
                                    </div>
                                </div>


                                {/* Panel for Updates */}
                                <div className="space-y-4 text-xs">
                                {/* Status Selector */}
                                <div>
                                    <label className="block text-slate-400 font-bold mb-1 uppercase tracking-wider">Current Lifecycle Stage</label>
                                    <select
                                        value={editProjData.status}
                                        disabled={selectedLocked}
                                        onChange={(e) => setEditProjData(p => ({ ...p, status: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none focus:border-demargo-orange disabled:opacity-60"
                                    >
                                        {STAGES.map(s => (
                                            <option key={s.key} value={s.key} disabled={s.key === 'completed'}>
                                                {s.label}{s.key === 'completed' ? ' (Director Approval Only)' : ''}
                                            </option>
                                        ))}
                                    </select>
                                    <p className="allow-custom-colors text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1.5 mt-1.5 font-medium rounded">
                                        Project completion requires confirmed installation, full payment and final approval from the Director.
                                    </p>
                                </div>

                                {/* Client Details Row */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase">Client Name</label>
                                        <input
                                            type="text"
                                            value={editProjData.clientName}
                                            onChange={(e) => setEditProjData(p => ({ ...p, clientName: e.target.value }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase">Client Phone</label>
                                        <input
                                            type="text"
                                            value={editProjData.clientPhone}
                                            onChange={(e) => setEditProjData(p => ({ ...p, clientPhone: e.target.value.replace(/\s+/g, '') }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase">Client Email</label>
                                        <input
                                            type="email"
                                            value={editProjData.clientEmail}
                                            onChange={(e) => setEditProjData(p => ({ ...p, clientEmail: e.target.value }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase">Total Estimate (GHS)</label>
                                        <input
                                            type="number"
                                            disabled={selectedLocked}
                                            value={editProjData.totalAmount}
                                            onChange={(e) => setEditProjData(p => ({ ...p, totalAmount: parseFloat(e.target.value) || 0 }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none disabled:opacity-60"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase text-[10px]">Additional Works (GHS)</label>
                                        <input
                                            type="number"
                                            min="0"
                                            disabled={selectedLocked}
                                            value={editProjData.approvedAdditionalWorks}
                                            onChange={(e) => setEditProjData(p => ({ ...p, approvedAdditionalWorks: parseFloat(e.target.value) || 0 }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none disabled:opacity-60"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase text-[10px]">Discounts (GHS)</label>
                                        <input
                                            type="number"
                                            min="0"
                                            disabled={selectedLocked}
                                            value={editProjData.approvedDiscounts}
                                            onChange={(e) => setEditProjData(p => ({ ...p, approvedDiscounts: parseFloat(e.target.value) || 0 }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none disabled:opacity-60"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-slate-500 font-bold mb-1 uppercase text-[10px]">Payment Due Date</label>
                                        <input
                                            type="date"
                                            disabled={selectedLocked}
                                            value={editProjData.paymentDueDate}
                                            onChange={(e) => setEditProjData(p => ({ ...p, paymentDueDate: e.target.value }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none disabled:opacity-60"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Site Address</label>
                                    <input
                                        type="text"
                                        value={editProjData.serviceAddress}
                                        onChange={(e) => setEditProjData(p => ({ ...p, serviceAddress: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>

                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Project Title</label>
                                    <input
                                        type="text"
                                        value={editProjData.projectTitle}
                                        onChange={(e) => setEditProjData(p => ({ ...p, projectTitle: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>

                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Project Description</label>
                                    <textarea
                                        rows="2"
                                        value={editProjData.projectDescription}
                                        onChange={(e) => setEditProjData(p => ({ ...p, projectDescription: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>

                                {/* 1. Measurement Settings */}
                                <div className="border-t border-slate-850 pt-4 space-y-3">
                                    <span className="font-extrabold text-white uppercase text-[10px] tracking-wider block">1. Measurements Information</span>
                                    <div className="space-y-3">
                                        <div>
                                            <label className="block text-slate-500 font-semibold mb-1">Measurement Date</label>
                                            <div className="flex gap-2">
                                                <input
                                                    type="datetime-local"
                                                    value={editProjData.measurementDate}
                                                    onChange={(e) => setEditProjData(p => ({ ...p, measurementDate: e.target.value }))}
                                                    className="flex-1 bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none focus:border-demargo-orange focus:ring-1 focus:ring-demargo-orange/20 transition-all duration-200"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        const inputEl = e.currentTarget.previousSibling;
                                                        if (inputEl) inputEl.blur();
                                                    }}
                                                    className="px-4 bg-slate-900 border border-slate-800 hover:border-demargo-orange hover:bg-slate-850 text-slate-300 hover:text-white font-extrabold uppercase tracking-wider text-[10px] transition-all duration-200 shadow-sm shrink-0 flex items-center justify-center gap-1.5"
                                                >
                                                    <span>OK</span>
                                                    <svg className="w-3.5 h-3.5 text-demargo-orange" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                    </svg>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                    {/* PDF Upload */}
                                    <div className="space-y-2">
                                        <label className="block text-slate-500 font-semibold">Site Measurement Documents (Max 5)</label>
                                        <div className="space-y-1.5 max-w-md">
                                            {(editProjData.measurementPdfUrls || []).map((fileItem, idx) => (
                                                <div key={idx} className="flex items-center justify-between bg-slate-900 border border-slate-850 p-2 text-xs text-slate-300 min-w-0 w-full">
                                                    <button 
                                                        type="button"
                                                        onClick={() => viewDocument(fileItem.url)}
                                                        className="text-left font-semibold truncate hover:underline hover:text-demargo-orange pr-2 flex-1 min-w-0"
                                                        title={fileItem.name}
                                                    >
                                                        📄 {fileItem.name}
                                                    </button>
                                                    <button 
                                                        type="button"
                                                        onClick={() => handleDeleteMeasurementPdf(idx)}
                                                        className="btn-delete-red allow-custom-colors text-[10px] font-bold px-2 py-1 rounded transition uppercase flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <span style={{ color: '#ffffff' }}>✕ Remove</span>
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                        {(editProjData.measurementPdfUrls || []).length < 5 && (
                                            <label className={`inline-block cursor-pointer px-3 py-2 text-xs font-bold border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 transition ${uploadingPdf ? 'opacity-50 cursor-not-allowed' : ''}`}>
                                                {uploadingPdf ? 'Uploading...' : '📎 Upload Measurement PDF'}
                                                <input 
                                                    type="file" 
                                                    accept=".pdf"
                                                    multiple
                                                    className="hidden"
                                                    disabled={uploadingPdf}
                                                    onChange={handlePdfUpload}
                                                />
                                            </label>
                                        )}
                                    </div>
                                </div>

                                {/* 2. Estimate & Follow-up Outreach Tracker (3-Touch Max Rule) */}
                                <div className="border-t border-slate-850 pt-5 space-y-4">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-850/70 pb-3">
                                        <div>
                                            <span className="font-extrabold text-white uppercase text-[11px] tracking-wider block">
                                                2. Estimate & Client Follow-up Tracking
                                            </span>
                                            <p className="text-[10px] text-slate-400 mt-0.5">
                                                Outreach policy: Up to 3 follow-ups (calls/messages) on estimate approval. Outreach halts after 3 attempts.
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            {!editProjData.estimateApproved && editProjData.estimateStatus !== 'approved' && (
                                                <button
                                                    type="button"
                                                    onClick={handleQuickApproveEstimate}
                                                    className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] uppercase tracking-wider rounded transition flex items-center gap-1 shadow-sm"
                                                >
                                                    <span>✓</span> Mark Estimate Approved
                                                </button>
                                            )}
                                            {editProjData.estimateStatus !== 'declined' && !editProjData.estimateApproved && (
                                                <button
                                                    type="button"
                                                    onClick={handleMarkEstimateDeclined}
                                                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-[10px] uppercase tracking-wider rounded border border-slate-700 transition"
                                                >
                                                    Mark Declined
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Outreach Status Policy Banner */}
                                    {(() => {
                                        const fuList = editProjData.estimateFollowUps || []
                                        const count = fuList.length
                                        const isApproved = editProjData.estimateApproved || editProjData.estimateStatus === 'approved'

                                        if (isApproved) {
                                            return (
                                                <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/40 flex items-start gap-3">
                                                    <span className="text-emerald-400 text-lg">✅</span>
                                                    <div className="flex-1">
                                                        <div className="text-xs font-bold text-emerald-300 uppercase tracking-wide">Estimate Approved by Client</div>
                                                        <p className="text-[11px] text-emerald-200/80 mt-0.5">Client has confirmed and approved this quote. Project can advance to fabric selection and sewing.</p>
                                                    </div>
                                                </div>
                                            )
                                        }

                                        if (count >= 3 || editProjData.estimateStatus === 'max_reached_stopped') {
                                            return (
                                                <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/40 space-y-2">
                                                    <div className="flex items-start justify-between gap-3">
                                                        <div className="flex items-start gap-2.5">
                                                            <span className="text-rose-400 text-lg">⛔</span>
                                                            <div>
                                                                <div className="text-xs font-black text-rose-300 uppercase tracking-wide">
                                                                    Outreach Halted (3 of 3 Attempts Reached)
                                                                </div>
                                                                <p className="text-[11px] text-rose-200/80 mt-0.5">
                                                                    Standard company policy reached: Client was contacted 3 times without confirmation. Outreach is stopped to avoid inconvenience. Do not call or message again unless client initiates.
                                                                </p>
                                                            </div>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={handleReopenFollowUp}
                                                            className="shrink-0 px-2 py-1 bg-rose-900/60 hover:bg-rose-800 text-rose-200 text-[10px] font-bold uppercase rounded border border-rose-700/50 transition"
                                                        >
                                                            Reopen Outreach
                                                        </button>
                                                    </div>
                                                </div>
                                            )
                                        }

                                        if (count > 0) {
                                            return (
                                                <div className="p-3.5 rounded-xl bg-amber-950/25 border border-amber-500/40 flex items-start justify-between gap-3">
                                                    <div className="flex items-start gap-2.5">
                                                        <span className="text-amber-400 text-lg">📞</span>
                                                        <div>
                                                            <div className="text-xs font-bold text-amber-300 uppercase tracking-wide">
                                                                Estimate Follow-up Active ({count} of 3 Touches)
                                                            </div>
                                                            <p className="text-[11px] text-amber-200/80 mt-0.5">
                                                                {3 - count === 1 ? '1 attempt remaining before outreach policy stops.' : `${3 - count} attempts remaining before outreach policy stops.`}
                                                            </p>
                                                        </div>
                                                    </div>
                                                    {!showFollowUpForm && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setNewFollowUp(prev => ({ ...prev, date: prev.date || getLocalDateTimeString() }))
                                                                setShowFollowUpForm(true)
                                                            }}
                                                            className="shrink-0 px-2.5 py-1 bg-demargo-orange hover:opacity-90 text-white text-[10px] font-bold uppercase rounded transition cursor-pointer"
                                                        >
                                                            + Log Touch #{count + 1}
                                                        </button>
                                                    )}
                                                </div>
                                            )
                                        }

                                        return (
                                            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-3">
                                                <div className="flex items-start gap-2.5">
                                                    <span className="text-slate-400 text-lg">⏳</span>
                                                    <div>
                                                        <div className="text-xs font-bold text-slate-300 uppercase tracking-wide">
                                                            Pending Initial Follow-up (0 of 3 Touches)
                                                        </div>
                                                        <p className="text-[11px] text-slate-400 mt-0.5">
                                                            Estimate has been sent. When you make a follow-up call or send a WhatsApp/SMS message, log it below.
                                                        </p>
                                                    </div>
                                                </div>
                                                {!showFollowUpForm && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setNewFollowUp(prev => ({ ...prev, date: prev.date || getLocalDateTimeString() }))
                                                            setShowFollowUpForm(true)
                                                        }}
                                                        className="shrink-0 px-2.5 py-1 bg-demargo-orange hover:opacity-90 text-white text-[10px] font-bold uppercase rounded transition cursor-pointer"
                                                    >
                                                        + Log 1st Follow-up
                                                    </button>
                                                )}
                                            </div>
                                        )
                                    })()}

                                    {/* 3-Touch Visual Stepper */}
                                    <div className="grid grid-cols-3 gap-2 pt-1 pb-1">
                                        {[1, 2, 3].map((touchNum) => {
                                            const fuList = editProjData.estimateFollowUps || []
                                            const entry = fuList.find(f => f.attempt === touchNum) || fuList[touchNum - 1]
                                            const isDone = !!entry
                                            const isCurrent = !isDone && fuList.length === touchNum - 1 && !editProjData.estimateApproved && editProjData.estimateStatus !== 'approved'

                                            // Styling rules:
                                            // - Final Touch #3 turns RED when active or completed
                                            // - Touches #1 & #2 turn YELLOW when active (highlighter indicator)
                                            // - All non-highlighted boxes are clean WHITE
                                            let boxClass = 'stepper-box-white'
                                            let isRed = false
                                            let isYellow = false

                                            if (touchNum === 3 && (isCurrent || isDone)) {
                                                boxClass = 'stepper-box-red'
                                                isRed = true
                                            } else if (isCurrent) {
                                                boxClass = 'stepper-box-yellow'
                                                isYellow = true
                                            } else {
                                                boxClass = 'stepper-box-white'
                                            }

                                            return (
                                                <div
                                                    key={touchNum}
                                                    className={`allow-custom-colors p-2.5 rounded-xl text-center transition ${boxClass}`}
                                                >
                                                    <div className="flex items-center justify-center gap-1.5 mb-1">
                                                        <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-extrabold ${
                                                            isRed
                                                                ? 'bg-red-600 text-white'
                                                                : isYellow
                                                                    ? 'bg-amber-500 text-slate-950'
                                                                    : isDone
                                                                        ? 'bg-emerald-600 text-white'
                                                                        : 'bg-slate-200 text-slate-600'
                                                        }`}>
                                                            {isDone ? '✓' : touchNum}
                                                        </span>
                                                        <span className={`text-[10px] font-extrabold uppercase tracking-wider ${
                                                            isRed
                                                                ? 'text-red-800'
                                                                : isYellow
                                                                    ? 'text-amber-950'
                                                                    : 'text-slate-800'
                                                        }`}>
                                                            {touchNum === 3 ? 'Final Touch #3' : `Touch #${touchNum}`}
                                                        </span>
                                                    </div>
                                                    {isDone ? (
                                                        <div className="text-[9px] space-y-0.5">
                                                            <div className={`font-semibold capitalize ${isRed ? 'text-red-900' : 'text-slate-700'}`}>
                                                                {entry.channel} • {formatDateOnly(entry.date)}
                                                            </div>
                                                            <div className={`truncate font-medium ${isRed ? 'text-red-700' : 'text-slate-600'}`}>
                                                                {entry.outcome ? entry.outcome.replace(/_/g, ' ') : 'Contacted'}
                                                            </div>
                                                        </div>
                                                    ) : isCurrent ? (
                                                        <div className={`text-[9px] font-bold ${isRed ? 'text-red-700' : 'text-amber-800'}`}>
                                                            {touchNum === 3 ? 'Final Touch: Ready to Log' : 'Ready to Log'}
                                                        </div>
                                                    ) : (
                                                        <div className="text-[9px] text-slate-400 font-medium">
                                                            {touchNum === 3 ? 'Outreach Stops Here' : 'Upcoming'}
                                                        </div>
                                                    )}
                                                </div>
                                            )
                                        })}
                                    </div>

                                    {/* Inline Follow-up Logger Form */}
                                    {showFollowUpForm && (
                                        <div className="bg-slate-950 border border-demargo-orange/50 p-4 rounded-2xl space-y-3">
                                            <div className="flex items-center justify-between border-b border-slate-850 pb-2">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-demargo-orange font-bold text-xs uppercase tracking-wider">
                                                        Log Outreach Touch #{(editProjData.estimateFollowUps || []).length + 1} of 3
                                                    </span>
                                                    {(editProjData.estimateFollowUps || []).length + 1 === 3 && (
                                                        <span className="px-1.5 py-0.5 bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[9px] font-extrabold uppercase rounded">
                                                            Policy: Final 3rd Touch
                                                        </span>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setShowFollowUpForm(false)}
                                                    className="text-slate-500 hover:text-white text-xs px-2 py-0.5 cursor-pointer"
                                                >
                                                    ✕ Close
                                                </button>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                                <div>
                                                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Outreach Channel *</label>
                                                    <select
                                                        value={newFollowUp.channel}
                                                        onChange={(e) => setNewFollowUp(p => ({ ...p, channel: e.target.value }))}
                                                        className="w-full bg-slate-900 border border-slate-800 text-white text-xs px-2.5 py-2 focus:outline-none focus:border-demargo-orange rounded"
                                                    >
                                                        <option value="call">📞 Phone Call</option>
                                                        <option value="whatsapp">💬 WhatsApp Message</option>
                                                        <option value="sms">📱 SMS Text</option>
                                                        <option value="email">✉️ Email</option>
                                                        <option value="in_person">🤝 In-Person / Meeting</option>
                                                    </select>
                                                </div>

                                                <div>
                                                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Date & Time *</label>
                                                    <input
                                                        type="datetime-local"
                                                        value={newFollowUp.date || ''}
                                                        onChange={(e) => setNewFollowUp(p => ({ ...p, date: e.target.value }))}
                                                        className="w-full bg-slate-900 border border-slate-800 text-white text-xs px-2.5 py-2 focus:outline-none focus:border-demargo-orange rounded"
                                                    />
                                                </div>

                                                <div>
                                                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Client Response / Outcome *</label>
                                                    <select
                                                        value={newFollowUp.outcome}
                                                        onChange={(e) => setNewFollowUp(p => ({ ...p, outcome: e.target.value }))}
                                                        className="w-full bg-slate-900 border border-slate-800 text-white text-xs px-2.5 py-2 focus:outline-none focus:border-demargo-orange rounded"
                                                    >
                                                        <option value="promised_review">Reviewing with partner/family</option>
                                                        <option value="promised_approval">Promised approval / payment soon</option>
                                                        <option value="requested_changes">Requested adjustments to estimate</option>
                                                        <option value="call_back_later">Busy, requested call back later</option>
                                                        <option value="no_answer">No answer / Phone rang out</option>
                                                        <option value="left_message">Left voicemail / WhatsApp sent</option>
                                                        <option value="undecided">Undecided / Delaying project</option>
                                                        <option value="not_interested">Not proceeding / Budget constraints</option>
                                                    </select>
                                                </div>
                                            </div>

                                            <div>
                                                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Outreach Notes / Client Discussion</label>
                                                <textarea
                                                    rows={2}
                                                    value={newFollowUp.notes}
                                                    onChange={(e) => setNewFollowUp(p => ({ ...p, notes: e.target.value }))}
                                                    placeholder="Enter details of conversation, feedback on quote, or agreed next steps..."
                                                    className="w-full bg-slate-900 border border-slate-800 text-white text-xs p-2.5 focus:outline-none focus:border-demargo-orange rounded placeholder-slate-600"
                                                />
                                            </div>

                                            <div className="flex items-center justify-end gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => setShowFollowUpForm(false)}
                                                    className="px-3 py-1.5 bg-slate-800 text-slate-300 text-xs font-semibold rounded hover:bg-slate-700 transition cursor-pointer"
                                                >
                                                    Cancel
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleLogFollowUp}
                                                    disabled={savingFollowUp}
                                                    className="px-4 py-1.5 bg-demargo-orange text-white text-xs font-bold uppercase tracking-wider rounded hover:opacity-90 transition disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                                                >
                                                    {savingFollowUp ? 'Saving Entry...' : `Save Touch #${(editProjData.estimateFollowUps || []).length + 1}`}
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Follow-up Outreach History Log */}
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider">
                                                Logged Outreach Records ({(editProjData.estimateFollowUps || []).length} / 3)
                                            </span>
                                            {!(editProjData.estimateFollowUps || []).length && (
                                                <span className="text-[10px] text-slate-600 italic">No follow-ups recorded yet</span>
                                            )}
                                        </div>

                                        {(editProjData.estimateFollowUps || []).length > 0 && (
                                            <div className="space-y-2">
                                                {(editProjData.estimateFollowUps || []).map((fu, idx) => {
                                                    const isEditing = editingFollowUpId === fu.id

                                                    if (isEditing) {
                                                        return (
                                                            <div key={fu.id || idx} className="bg-slate-950 border border-blue-500/60 p-3.5 rounded-xl space-y-3 shadow-md">
                                                                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                                                                    <div className="flex items-center gap-2">
                                                                        <span className="text-blue-400 font-bold text-xs uppercase tracking-wide">
                                                                            ✏️ Edit Outreach Touch #{fu.attempt || idx + 1}
                                                                        </span>
                                                                    </div>
                                                                    <button
                                                                        type="button"
                                                                        onClick={cancelEditFollowUp}
                                                                        className="text-slate-500 hover:text-white text-xs px-2 py-0.5 cursor-pointer"
                                                                    >
                                                                        ✕ Cancel
                                                                    </button>
                                                                </div>

                                                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                                                    <div>
                                                                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Outreach Channel *</label>
                                                                        <select
                                                                            value={editFollowUpData.channel}
                                                                            onChange={(e) => setEditFollowUpData(p => ({ ...p, channel: e.target.value }))}
                                                                            className="w-full bg-slate-900 border border-slate-800 text-white text-xs px-2 py-1.5 focus:outline-none focus:border-blue-400 rounded"
                                                                        >
                                                                            <option value="call">📞 Phone Call</option>
                                                                            <option value="whatsapp">💬 WhatsApp Message</option>
                                                                            <option value="sms">📱 SMS Text</option>
                                                                            <option value="email">✉️ Email</option>
                                                                            <option value="in_person">🤝 In-Person / Meeting</option>
                                                                        </select>
                                                                    </div>

                                                                    <div>
                                                                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Date & Time *</label>
                                                                        <input
                                                                            type="datetime-local"
                                                                            value={editFollowUpData.date}
                                                                            onChange={(e) => setEditFollowUpData(p => ({ ...p, date: e.target.value }))}
                                                                            className="w-full bg-slate-900 border border-slate-800 text-white text-xs px-2 py-1.5 focus:outline-none focus:border-blue-400 rounded"
                                                                        />
                                                                    </div>

                                                                    <div>
                                                                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Response / Outcome *</label>
                                                                        <select
                                                                            value={editFollowUpData.outcome}
                                                                            onChange={(e) => setEditFollowUpData(p => ({ ...p, outcome: e.target.value }))}
                                                                            className="w-full bg-slate-900 border border-slate-800 text-white text-xs px-2 py-1.5 focus:outline-none focus:border-blue-400 rounded"
                                                                        >
                                                                            <option value="promised_review">Reviewing with partner/family</option>
                                                                            <option value="promised_approval">Promised approval / payment soon</option>
                                                                            <option value="requested_changes">Requested adjustments to estimate</option>
                                                                            <option value="call_back_later">Busy, requested call back later</option>
                                                                            <option value="no_answer">No answer / Phone rang out</option>
                                                                            <option value="left_message">Left voicemail / WhatsApp sent</option>
                                                                            <option value="undecided">Undecided / Delaying project</option>
                                                                            <option value="not_interested">Not proceeding / Budget constraints</option>
                                                                        </select>
                                                                    </div>
                                                                </div>

                                                                <div>
                                                                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Outreach Notes / Discussion</label>
                                                                    <textarea
                                                                        rows={2}
                                                                        value={editFollowUpData.notes}
                                                                        onChange={(e) => setEditFollowUpData(p => ({ ...p, notes: e.target.value }))}
                                                                        className="w-full bg-slate-900 border border-slate-800 text-white text-xs p-2 focus:outline-none focus:border-blue-400 rounded placeholder-slate-600"
                                                                    />
                                                                </div>

                                                                <div className="flex items-center justify-end gap-2 pt-1">
                                                                    <button
                                                                        type="button"
                                                                        onClick={cancelEditFollowUp}
                                                                        className="px-3 py-1 bg-slate-800 text-slate-300 text-xs font-semibold rounded hover:bg-slate-700 transition cursor-pointer"
                                                                    >
                                                                        Cancel
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleSaveEditFollowUp(fu.id)}
                                                                        disabled={savingEditFollowUp}
                                                                        className="px-3.5 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold uppercase tracking-wider rounded transition cursor-pointer disabled:opacity-50"
                                                                    >
                                                                        {savingEditFollowUp ? 'Saving...' : 'Save Changes'}
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        )
                                                    }

                                                    return (
                                                        <div key={fu.id || idx} className="bg-slate-950 border border-slate-850 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                                            <div className="space-y-1 flex-1">
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[9px] font-black uppercase rounded">
                                                                        Touch #{fu.attempt || idx + 1}
                                                                    </span>
                                                                    <span className="text-xs font-bold text-white capitalize">
                                                                        {fu.channel === 'call' ? '📞 Phone Call' :
                                                                         fu.channel === 'whatsapp' ? '💬 WhatsApp' :
                                                                         fu.channel === 'sms' ? '📱 SMS' :
                                                                         fu.channel === 'email' ? '✉️ Email' : '🤝 In-Person'}
                                                                    </span>
                                                                    <span className="text-[10px] text-slate-400">
                                                                        • {fu.date ? new Date(fu.date).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' }) : 'Logged'}
                                                                    </span>
                                                                    <span className="px-1.5 py-0.2 bg-slate-800 text-slate-300 text-[9px] font-semibold rounded">
                                                                        Outcome: {(fu.outcome || '').replace(/_/g, ' ')}
                                                                    </span>
                                                                </div>
                                                                {fu.notes && (
                                                                    <p className="text-xs text-slate-300 bg-slate-900/60 p-2 rounded border border-slate-850 mt-1">
                                                                        "{fu.notes}"
                                                                    </p>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => startEditFollowUp(fu)}
                                                                    className="allow-custom-colors px-2.5 py-1 text-[10px] font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition uppercase shadow-xs flex items-center gap-1 cursor-pointer"
                                                                    title="Edit this outreach record"
                                                                >
                                                                    <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
                                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                                    </svg>
                                                                    <span style={{ color: '#ffffff' }}>Edit</span>
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDeleteFollowUp(fu.id)}
                                                                    className="btn-delete-red allow-custom-colors px-2.5 py-1 text-[10px] font-bold text-white bg-red-600 hover:bg-red-700 rounded-md transition uppercase shadow-xs flex items-center gap-1 cursor-pointer"
                                                                    title="Delete this outreach record"
                                                                >
                                                                    <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                                    </svg>
                                                                    <span style={{ color: '#ffffff' }}>Delete</span>
                                                                </button>
                                                            </div>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )}
                                    </div>

                                    {/* Estimate Documents Upload & Approval Checkbox */}
                                    <div className="pt-3 border-t border-slate-850/60 space-y-3">
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="checkbox"
                                                id="estApprovedCheck"
                                                checked={editProjData.estimateApproved}
                                                onChange={(e) => setEditProjData(p => ({
                                                    ...p,
                                                    estimateApproved: e.target.checked,
                                                    estimateStatus: e.target.checked ? 'approved' : p.estimateStatus
                                                }))}
                                                className="w-4 h-4 bg-slate-950 border border-slate-850 accent-demargo-orange focus:outline-none"
                                            />
                                            <label htmlFor="estApprovedCheck" className="text-slate-300 font-bold uppercase text-[10px]">
                                                Estimate Approved by Client (Manual Confirmation)
                                            </label>
                                        </div>

                                        <div className="space-y-2">
                                            <label className="block text-slate-400 font-semibold text-xs">Client Estimate Documents (Max 5)</label>
                                            <div className="space-y-1.5 max-w-md">
                                                {(editProjData.estimatePdfUrls || []).map((fileItem, idx) => (
                                                    <div key={idx} className="flex items-center justify-between bg-slate-900 border border-slate-850 p-2 text-xs text-slate-300 min-w-0 w-full rounded">
                                                        <button 
                                                            type="button"
                                                            onClick={() => viewDocument(fileItem.url)}
                                                            className="text-left font-semibold truncate hover:underline hover:text-demargo-orange pr-2 flex-1 min-w-0"
                                                            title={fileItem.name}
                                                        >
                                                            📄 {fileItem.name}
                                                        </button>
                                                        <button 
                                                            type="button"
                                                            onClick={() => handleDeleteEstimatePdf(idx)}
                                                            className="btn-delete-red allow-custom-colors text-[10px] font-bold px-2 py-1 rounded transition uppercase flex items-center gap-1 cursor-pointer"
                                                        >
                                                            <span style={{ color: '#ffffff' }}>✕ Remove</span>
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                            {(editProjData.estimatePdfUrls || []).length < 5 && (
                                                <label className={`inline-block cursor-pointer px-3 py-2 text-xs font-bold border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 transition rounded ${uploadingEstimatePdf ? 'opacity-50 cursor-not-allowed' : ''}`}>
                                                    {uploadingEstimatePdf ? 'Uploading...' : '📎 Upload Estimate PDF'}
                                                    <input 
                                                        type="file" 
                                                        accept=".pdf"
                                                        multiple
                                                        className="hidden"
                                                        disabled={uploadingEstimatePdf}
                                                        onChange={handleEstimatePdfUpload}
                                                    />
                                                </label>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {/* 3. Fabric selection */}
                                <div className="border-t border-slate-850 pt-4 space-y-3">
                                    <span className="font-extrabold text-white uppercase text-[10px] tracking-wider block">3. Fabric Selections</span>
                                    <div>
                                        <label className="block text-slate-500 font-semibold mb-1">Selected Fabric Codes</label>
                                        <input
                                            type="text"
                                            value={editProjData.selectedFabrics}
                                            onChange={(e) => setEditProjData(p => ({ ...p, selectedFabrics: e.target.value }))}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                            placeholder="E.g Velvet blue (Code: BL-03)"
                                        />
                                    </div>
                                </div>

                                {/* 4. Installation scheduling & physical completion confirmation */}
                                <div className="border-t border-slate-850 pt-4 space-y-3">
                                    <span className="font-extrabold text-white uppercase text-[10px] tracking-wider block">4. Installation Information & Physical Completion</span>
                                    <div>
                                        <label className="block text-slate-500 font-semibold mb-1">Installation Date</label>
                                        <div className="flex gap-2">
                                            <input
                                                type="datetime-local"
                                                disabled={selectedLocked}
                                                value={editProjData.installationDate}
                                                onChange={(e) => setEditProjData(p => ({ ...p, installationDate: e.target.value }))}
                                                className="flex-1 bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none focus:border-demargo-orange focus:ring-1 focus:ring-demargo-orange/20 transition-all duration-200 disabled:opacity-60"
                                            />
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    const inputEl = e.currentTarget.previousSibling;
                                                    if (inputEl) inputEl.blur();
                                                }}
                                                className="px-4 bg-slate-900 border border-slate-800 hover:border-demargo-orange hover:bg-slate-850 text-slate-300 hover:text-white font-extrabold uppercase tracking-wider text-[10px] transition-all duration-200 shadow-sm shrink-0 flex items-center justify-center gap-1.5"
                                            >
                                                <span>OK</span>
                                                <svg className="w-3.5 h-3.5 text-demargo-orange" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                </svg>
                                            </button>
                                        </div>
                                    </div>

                                    {selectedProject.installationCompleted === true ? (
                                        <div className="allow-custom-colors bg-emerald-50 border border-emerald-200 p-3 rounded-xl space-y-1 text-[11px] text-emerald-950">
                                            <div className="font-black uppercase tracking-wider text-emerald-800">
                                                ✓ Physical Installation Confirmed Finished
                                            </div>
                                            <div>
                                                Confirmed At: {selectedProject.installationCompletedAt ? new Date(selectedProject.installationCompletedAt).toLocaleString('en-GH') : 'Recorded'}
                                            </div>
                                            {selectedProject.installationConfirmedBy && (
                                                <div>
                                                    Confirmed By: {selectedProject.installationConfirmedBy.name || selectedProject.installationConfirmedBy.email}
                                                </div>
                                            )}
                                            {selectedProject.installationCompletionRemarks && (
                                                <div>Remarks: {selectedProject.installationCompletionRemarks}</div>
                                            )}
                                            {(selectedProject.installationEvidenceUrls || []).length > 0 && (
                                                <div className="flex flex-wrap gap-2 pt-1">
                                                    {selectedProject.installationEvidenceUrls.map((ev, idx) => (
                                                        <button
                                                            key={idx}
                                                            type="button"
                                                            onClick={() => viewDocument(ev.url)}
                                                            className="underline font-bold text-emerald-900 cursor-pointer"
                                                        >
                                                            📎 {ev.name || `Evidence ${idx + 1}`}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    ) : (selectedProject.status === 'installation' || selectedProject.status === 'correction') && !selectedLocked ? (
                                        <div className="allow-custom-colors bg-amber-50 border border-amber-300 p-3.5 rounded-xl space-y-2.5">
                                            <div className="text-[11px] font-black uppercase tracking-wider text-amber-900">
                                                Physical Installation Completion Confirmation
                                            </div>
                                            <p className="text-[11px] text-amber-900 leading-relaxed">
                                                Confirming installation records operational completion internally while keeping the official lifecycle stage and client tracker at <strong>INSTALLATION</strong> until full payment and Director approval.
                                            </p>
                                            <textarea
                                                rows="2"
                                                value={installConfirmRemarks}
                                                onChange={(e) => setInstallConfirmRemarks(e.target.value)}
                                                placeholder="Optional installation completion remarks (e.g., all rooms mounted & dressed cleanly)..."
                                                className="w-full bg-white border border-amber-300 text-black px-2.5 py-2 text-xs rounded focus:outline-none"
                                            />
                                            <div>
                                                <label className="block text-[10px] font-bold text-amber-900 mb-1 uppercase">
                                                    Supporting Installation Evidence (Optional photo/PDF)
                                                </label>
                                                <input
                                                    type="file"
                                                    accept="image/*,.pdf"
                                                    onChange={(e) => setInstallEvidenceFile(e.target.files[0] || null)}
                                                    className="w-full text-[11px] bg-white border border-amber-300 p-1.5 rounded"
                                                />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={handleConfirmInstallationFinished}
                                                disabled={confirmingInstallation}
                                                className="allow-custom-colors w-full py-2.5 bg-black hover:bg-slate-800 text-demargo-orange font-black uppercase tracking-wider text-[11px] rounded transition cursor-pointer disabled:opacity-50"
                                            >
                                                {confirmingInstallation ? 'Confirming Installation...' : 'CONFIRM INSTALLATION FINISHED'}
                                            </button>
                                        </div>
                                    ) : null}
                                </div>

                                {/* Save Button */}
                                <button
                                    type="button"
                                    onClick={handleUpdateProject}
                                    disabled={updatingProject || selectedLocked}
                                    className="w-full py-3 bg-demargo-orange hover:bg-orange-600 text-black font-extrabold transition uppercase tracking-wider text-xs cursor-pointer disabled:opacity-50"
                                >
                                    {selectedLocked ? 'Project Locked (Director Reopen Required)' : updatingProject ? 'Saving Changes...' : 'Save All Changes'}
                                </button>
                            </div>

                            {/* Ledger / Logging offline manual payments */}
                            <div className="border-t border-slate-850 pt-6 space-y-4">
                                <span className="font-extrabold text-white uppercase text-[10px] tracking-wider block">5. Log Manual/Offline Payment</span>
                                <form onSubmit={handleLogPayment} className="space-y-3 text-xs">
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        <div className="sm:col-span-2">
                                            <label className="block text-slate-500 mb-1">Payment Amount (GHS)</label>
                                            <input
                                                type="number"
                                                required
                                                placeholder="0.00"
                                                value={manualPayment.amount}
                                                onChange={(e) => setManualPayment(p => ({ ...p, amount: e.target.value }))}
                                                className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 focus:outline-none"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-slate-500 mb-1">Method</label>
                                            <select
                                                value={manualPayment.method}
                                                onChange={(e) => setManualPayment(p => ({ ...p, method: e.target.value }))}
                                                className="w-full bg-slate-950 border border-slate-850 text-white px-2 py-2 focus:outline-none"
                                            >
                                                <option value="cash">Cash</option>
                                                <option value="bank_transfer">Bank Trans</option>
                                                <option value="mobile_money">MoMo</option>
                                                <option value="cheque">Cheque</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block text-slate-500 mb-1">Upload Receipt (PDF or DOCX) *</label>
                                        <input
                                            type="file"
                                            required
                                            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                                            onChange={(e) => setManualPaymentFile(e.target.files[0])}
                                            className="w-full bg-slate-950 border border-slate-850 text-white px-3 py-2 text-xs focus:outline-none"
                                        />
                                    </div>
                                    <button
                                        type="submit"
                                        disabled={loggingPayment || selectedLocked}
                                        className="w-full py-2 bg-emerald-700 hover:bg-emerald-650 text-white font-bold transition uppercase tracking-wider text-[10px] disabled:opacity-50"
                                    >
                                        {selectedLocked ? 'Payments Locked (Completed)' : loggingPayment ? 'Logging...' : 'Log Offline Payment'}
                                    </button>
                                </form>
                            </div>

                            {/* Payments List for Selected Project */}
                            <div className="border-t border-slate-850 pt-6">
                                <span className="font-extrabold text-white uppercase text-[10px] tracking-wider block mb-3">Project Ledger</span>
                                {loadingPayments ? (
                                    <p className="text-[10px] text-slate-500 italic">Syncing payment ledgers...</p>
                                ) : projectPayments.length === 0 ? (
                                    <p className="text-[10px] text-slate-500 italic">No payments logged under this project.</p>
                                ) : (
                                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                                        {projectPayments.map(p => (
                                            <div key={p.id} className="p-3 bg-slate-950 border border-slate-850 text-[10px] space-y-1.5">
                                                <div className="flex justify-between items-center">
                                                    <span className="font-bold text-slate-200">GHS {p.amount.toLocaleString('en-GH')}</span>
                                                    {p.status === 'pending' ? (
                                                        <span className="px-1.5 py-0.5 text-[8px] font-black bg-orange-900/30 border border-orange-700/50 text-orange-400 uppercase animate-pulse">PENDING VERIFY</span>
                                                    ) : (
                                                        <span className="px-1.5 py-0.5 text-[8px] font-black bg-green-900/30 border border-green-700/50 text-green-400 uppercase">VERIFIED</span>
                                                    )}
                                                </div>
                                                <div className="flex justify-between text-slate-500">
                                                    <span>Ref: {p.reference?.substring(0, 18)}</span>
                                                    <span className="capitalize">{p.paymentMethod?.replace('_', ' ')}</span>
                                                </div>
                                                <div className="flex justify-between items-center">
                                                    <span className="text-slate-600">{p.paidAt ? new Date(p.paidAt).toLocaleString('en-GH') : ''}</span>
                                                    <div className="flex items-center gap-2">
                                                        {p.receiptUrl && (
                                                            <button
                                                                type="button"
                                                                onClick={() => viewDocument(p.receiptUrl)}
                                                                className="text-demargo-orange hover:underline text-[9px] font-bold"
                                                            >
                                                                📄 Receipt
                                                            </button>
                                                        )}
                                                        {p.status === 'pending' && !selectedLocked && (
                                                            <button
                                                                onClick={() => handleVerifyPayment(selectedProject.id, p.id, p.amount)}
                                                                className="px-2 py-0.5 bg-emerald-800 hover:bg-emerald-700 text-emerald-200 text-[8px] font-bold uppercase transition"
                                                            >
                                                                ✓ Approve
                                                            </button>
                                                        )}
                                                        {!selectedLocked && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDeletePayment(p.id, p.amount, p.status !== 'pending')}
                                                                className="btn-delete-red allow-custom-colors px-2 py-0.5 text-[9px] font-bold uppercase rounded transition flex items-center gap-1 cursor-pointer"
                                                            >
                                                                <span style={{ color: '#ffffff' }}>✕ Delete</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Project Conversation (moved to bottom) */}
                            <div className="mt-4 bg-slate-950 border border-slate-850 rounded-3xl p-5 flex flex-col h-[460px]">
                                <div className="flex items-center justify-between pb-3 border-b border-slate-850">
                                    <div className="flex items-center gap-2">
                                        <div className="w-2.5 h-2.5 rounded-full bg-demargo-orange animate-pulse" />
                                        <span className="text-[10px] uppercase tracking-wider font-bold text-white">Project Conversation</span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-[9px] text-slate-500 font-semibold bg-slate-900 border border-slate-850 px-2 py-0.5 rounded-full">{(selectedProject.messages || []).length} messages</span>
                                        {(selectedProject.messages || []).length > 0 && (
                                            <button
                                                type="button"
                                                onClick={handleClearChat}
                                                disabled={clearingChat}
                                                className="btn-delete-red allow-custom-colors text-[9px] rounded-full px-2.5 py-1 font-semibold transition-all flex items-center gap-1 shrink-0 disabled:opacity-50 cursor-pointer"
                                                title="Clear conversation history"
                                            >
                                                <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                </svg>
                                                <span style={{ color: '#ffffff' }}>Clear Chat</span>
                                            </button>
                                        )}
                                    </div>
                                </div>
                                
                                {/* Messages list */}
                                <div ref={messagesListRef} className="flex-1 overflow-y-auto space-y-4 my-3 pr-1 scroll-smooth" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y', overscrollBehavior: 'contain' }}>
                                    {(selectedProject.messages || []).length === 0 ? (
                                        <div className="h-full flex flex-col justify-center items-center text-center text-slate-500 py-10">
                                            <span className="text-2xl mb-1">💬</span>
                                            <p className="text-[11px] italic">No messages yet. Send a note to start the chat.</p>
                                        </div>
                                    ) : (
                                        selectedProject.messages.map((msg) => {
                                            const isAdmin = msg.sender === 'admin'
                                            const clientInitial = selectedProject.clientName ? selectedProject.clientName.trim().charAt(0).toUpperCase() : 'C'
                                            return (
                                                <div key={msg.id} className={`flex w-full gap-2.5 ${isAdmin ? 'justify-end' : 'justify-start'}`}>
                                                    {!isAdmin && (
                                                        <div className="w-7 h-7 rounded-full bg-slate-800 text-slate-200 border border-slate-700 font-black text-xs flex items-center justify-center shrink-0 shadow-sm" title={selectedProject.clientName}>
                                                            {clientInitial}
                                                        </div>
                                                    )}
                                                    <div className={`max-w-[75%] rounded-2xl px-4 py-2.5 shadow-sm text-xs relative ${
                                                        isAdmin 
                                                            ? 'bg-demargo-orange text-black font-semibold rounded-tr-none' 
                                                            : 'bg-slate-900 text-slate-100 border border-slate-800 rounded-tl-none'
                                                    }`}>
                                                        <p className="whitespace-pre-line leading-relaxed">{msg.body}</p>
                                                        {isAdmin ? (
                                                            <div className="flex items-center justify-end gap-1 text-[8px] mt-1.5 text-black/60">
                                                                <span>{new Date(msg.createdAt).toLocaleTimeString('en-GH', { hour: '2-digit', minute: '2-digit' })}</span>
                                                                {msg.readByClient ? (
                                                                    <span className="text-black font-black text-[9px] leading-none" title="Read by Client">✓✓</span>
                                                                ) : (
                                                                    <span className="text-black/40 font-black text-[9px] leading-none" title="Sent">✓</span>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span className="block text-[8px] mt-1.5 text-right text-slate-500">
                                                                {new Date(msg.createdAt).toLocaleTimeString('en-GH', { hour: '2-digit', minute: '2-digit' })}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {isAdmin && (
                                                        <div className="w-7 h-7 rounded-full bg-black text-white font-black text-xs flex items-center justify-center shrink-0 shadow-sm border border-slate-700" title="Admin">
                                                            A
                                                        </div>
                                                    )}
                                                </div>
                                            )
                                        })
                                    )}
                                </div>
                                
                                {/* Inline reply bar */}
                                <div className="flex gap-2 items-center bg-slate-900 border border-slate-850 rounded-full px-4 py-2 focus-within:border-demargo-orange focus-within:ring-1 focus-within:ring-demargo-orange/20 transition">
                                    <input
                                        type="text"
                                        value={replyInput}
                                        onChange={(e) => setReplyInput(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && replyInput.trim() && !sendingReply) {
                                                handleSendReply()
                                            }
                                        }}
                                        placeholder="Write your admin reply..."
                                        className="flex-1 bg-transparent text-xs text-white placeholder-slate-650 focus:outline-none border-none outline-none"
                                        disabled={sendingReply}
                                    />
                                    <button
                                        type="button"
                                        onClick={handleSendReply}
                                        disabled={sendingReply || !replyInput.trim()}
                                        className="p-1 text-demargo-orange hover:text-orange-400 disabled:opacity-30 transition shrink-0"
                                    >
                                        <svg className="w-4 h-4 transform rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {/* Danger Zone: Delete Record Button (hidden on locked completed projects) */}
                            {!selectedLocked && (
                            <div className="pt-4 border-t border-slate-850 flex justify-end">
                                <button
                                    type="button"
                                    onClick={() => requestDeleteProject(selectedProject.id, selectedProject.clientName)}
                                    className="btn-delete-red allow-custom-colors px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-md transition flex items-center gap-2 cursor-pointer"
                                >
                                    <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                    </svg>
                                    <span style={{ color: '#ffffff' }}>Delete Project Record</span>
                                </button>
                            </div>
                            )}
                        </div>
                        )
                        })()}
                    </div>
                </div>

                <ClientAnalyticsSection projects={projects} />
            </div>

            {/* CREATE PROJECT MODAL */}
            {showCreateModal && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl relative">
                        <div className="absolute top-0 left-0 w-2 h-full bg-demargo-orange" />
                        <div className="flex justify-between items-center pb-2 border-b border-slate-800">
                            <h3 className="font-black text-white uppercase text-sm tracking-wider">Create New Client Project</h3>
                            <button
                                onClick={() => setShowCreateModal(false)}
                                className="text-slate-400 hover:text-white transition font-bold"
                            >
                                ✕
                            </button>
                        </div>

                        <form onSubmit={handleCreateProject} className="space-y-4 text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Client Name</label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="Kofi Mensah"
                                        value={newProjData.clientName}
                                        onChange={(e) => setNewProjData(p => ({ ...p, clientName: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Client Phone</label>
                                    <input
                                        type="tel"
                                        required
                                        placeholder="0241234567"
                                        value={newProjData.clientPhone}
                                        onChange={(e) => setNewProjData(p => ({ ...p, clientPhone: e.target.value.replace(/\s+/g, '') }))}
                                        className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Client Email</label>
                                    <input
                                        type="email"
                                        placeholder="kofi@example.com"
                                        value={newProjData.clientEmail}
                                        onChange={(e) => setNewProjData(p => ({ ...p, clientEmail: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Total Estimate Amount (GHS)</label>
                                    <input
                                        type="number"
                                        placeholder="0.00"
                                        value={newProjData.totalAmount}
                                        onChange={(e) => setNewProjData(p => ({ ...p, totalAmount: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-slate-500 font-bold mb-1 uppercase">Project Title</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="Living Room Drapes & Wooden Blinds"
                                    value={newProjData.projectTitle}
                                    onChange={(e) => setNewProjData(p => ({ ...p, projectTitle: e.target.value }))}
                                    className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                />
                            </div>

                            <div>
                                <label className="block text-slate-500 font-bold mb-1 uppercase">Project Description</label>
                                <textarea
                                    rows="2"
                                    placeholder="Provide project details or special requests..."
                                    value={newProjData.projectDescription}
                                    onChange={(e) => setNewProjData(p => ({ ...p, projectDescription: e.target.value }))}
                                    className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                />
                            </div>

                            <div>
                                <label className="block text-slate-500 font-bold mb-1 uppercase">Service Site Address</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="Cantonments, Accra Ghana"
                                    value={newProjData.serviceAddress}
                                    onChange={(e) => setNewProjData(p => ({ ...p, serviceAddress: e.target.value }))}
                                    className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Measurement Date & Time</label>
                                    <input
                                        type="datetime-local"
                                        value={newProjData.measurementDate}
                                        onChange={(e) => setNewProjData(p => ({ ...p, measurementDate: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-slate-500 font-bold mb-1 uppercase">Installation Date & Time</label>
                                    <input
                                        type="datetime-local"
                                        value={newProjData.installationDate}
                                        onChange={(e) => setNewProjData(p => ({ ...p, installationDate: e.target.value }))}
                                        className="w-full bg-slate-950 border border-slate-800 text-white px-3 py-2 focus:outline-none"
                                    />
                                </div>
                            </div>

                            <button
                                type="submit"
                                disabled={creatingProject}
                                className="w-full py-3 bg-demargo-orange text-white font-bold hover:opacity-90 transition-opacity uppercase tracking-wider text-xs disabled:opacity-50"
                            >
                                {creatingProject ? 'Creating project...' : 'Create Project Record'}
                            </button>
                        </form>
                    </div>
                </div>
            )}

            {/* Customer Demographics Excel Export Modal */}
            {showExportModal && (
                <div 
                    className="dem-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto"
                    onClick={() => !exporting && setShowExportModal(false)}
                >
                    <div 
                        className="dem-modal-card allow-custom-colors dem-rounded-2xl max-w-2xl w-full p-6 sm:p-8 relative text-slate-800 space-y-6 my-8 animate-scale-up"
                        onClick={e => e.stopPropagation()}
                    >
                        {/* Header */}
                        <div className="flex justify-between items-start border-b border-slate-100 pb-5">
                            <div className="flex items-start gap-4">
                                <div className="dem-rounded-xl w-11 h-11 bg-emerald-50 border border-emerald-200/80 flex items-center justify-center flex-shrink-0 text-emerald-600 shadow-sm">
                                    <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                    </svg>
                                </div>
                                <div>
                                    <div className="flex items-center gap-2 mb-1">
                                        <span className="dem-rounded-full px-2.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold tracking-wide">
                                            Microsoft Excel (.xlsx)
                                        </span>
                                    </div>
                                    <h3 className="text-xl font-bold text-slate-900 tracking-tight">Export Customer Demographics</h3>
                                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                                        Download a formatted multi-sheet Excel spreadsheet with client profiles, geographic distribution, and revenue analytics.
                                    </p>
                                </div>
                            </div>
                            <button
                                onClick={() => !exporting && setShowExportModal(false)}
                                className="dem-rounded-full w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                                title="Close modal"
                            >
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        {/* Export Scope Selector */}
                        <div className="space-y-2.5">
                            <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block">
                                1. Select Customer Scope
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {/* Option 1: All Onboarded Customers */}
                                <button
                                    type="button"
                                    onClick={() => setExportScope('all')}
                                    className={`p-4 text-left transition relative flex flex-col justify-between ${
                                        exportScope === 'all'
                                            ? 'dem-scope-card-active shadow-sm'
                                            : 'dem-scope-card-inactive'
                                    }`}
                                >
                                    <div>
                                        <div className="flex items-center justify-between mb-2">
                                            <div className="flex items-center gap-2">
                                                <div className={`w-4 h-4 dem-rounded-full border flex items-center justify-center ${
                                                    exportScope === 'all' ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300 bg-white'
                                                }`}>
                                                    {exportScope === 'all' && (
                                                        <div className="w-1.5 h-1.5 dem-rounded-full bg-white" />
                                                    )}
                                                </div>
                                                <span className="text-xs font-bold text-slate-900">All Customers</span>
                                            </div>
                                            <span className={`text-[11px] font-bold px-2.5 py-0.5 dem-rounded-full ${
                                                exportScope === 'all' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                                            }`}>
                                                {projectsWithCorrectBalance.length} Records
                                            </span>
                                        </div>
                                        <p className="text-[11px] text-slate-500 leading-normal">
                                            Complete client database across all project stages and history.
                                        </p>
                                    </div>
                                </button>

                                {/* Option 2: Filtered Selection */}
                                <button
                                    type="button"
                                    onClick={() => setExportScope('filtered')}
                                    className={`p-4 text-left transition relative flex flex-col justify-between ${
                                        exportScope === 'filtered'
                                            ? 'dem-scope-card-active shadow-sm'
                                            : 'dem-scope-card-inactive'
                                    }`}
                                >
                                    <div>
                                        <div className="flex items-center justify-between mb-2">
                                            <div className="flex items-center gap-2">
                                                <div className={`w-4 h-4 dem-rounded-full border flex items-center justify-center ${
                                                    exportScope === 'filtered' ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300 bg-white'
                                                }`}>
                                                    {exportScope === 'filtered' && (
                                                        <div className="w-1.5 h-1.5 dem-rounded-full bg-white" />
                                                    )}
                                                </div>
                                                <span className="text-xs font-bold text-slate-900">Filtered View</span>
                                            </div>
                                            <span className={`text-[11px] font-bold px-2.5 py-0.5 dem-rounded-full ${
                                                exportScope === 'filtered' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                                            }`}>
                                                {sortedProjects.length} Records
                                            </span>
                                        </div>
                                        <p className="text-[11px] text-slate-500 leading-normal">
                                            {statusFilter !== 'all' 
                                                ? `Matching stage "${STAGES.find(s => s.key === statusFilter)?.label || statusFilter}"`
                                                : searchQuery 
                                                    ? `Matching query "${searchQuery}"`
                                                    : 'Currently visible search & filter results'}
                                        </p>
                                    </div>
                                </button>
                            </div>
                        </div>

                        {/* Live Demographics Overview Card */}
                        {(() => {
                            const targetList = exportScope === 'filtered' ? sortedProjects : projectsWithCorrectBalance
                            const targetTotalVal = targetList.reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0)
                            const targetPaidVal = targetList.reduce((sum, p) => sum + (Number(p.amountPaid) || 0), 0)
                            const areasSet = new Set(targetList.map(p => (p.serviceAddress || '').split(',')[0].trim()).filter(Boolean))
                            const avgVal = targetList.length ? Math.round(targetTotalVal / targetList.length) : 0

                            return (
                                <div className="dem-rounded-xl bg-slate-50 border border-slate-200/90 p-4 space-y-3">
                                    <div className="flex justify-between items-center text-xs">
                                        <span className="text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                                            Selected Dataset Overview ({targetList.length} Clients)
                                        </span>
                                        <span className="text-slate-900 font-semibold font-mono text-xs">
                                            Total: GHS {targetTotalVal.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                                        <div className="bg-white p-2.5 dem-rounded-lg border border-slate-200/70 shadow-2xs">
                                            <span className="text-[10px] text-slate-500 font-medium block uppercase tracking-wide">Customers</span>
                                            <span className="text-base font-bold text-slate-900 mt-0.5 block">{targetList.length}</span>
                                        </div>
                                        <div className="bg-white p-2.5 dem-rounded-lg border border-slate-200/70 shadow-2xs">
                                            <span className="text-[10px] text-slate-500 font-medium block uppercase tracking-wide">Locations</span>
                                            <span className="text-base font-bold text-demargo-orange mt-0.5 block">{areasSet.size} areas</span>
                                        </div>
                                        <div className="bg-white p-2.5 dem-rounded-lg border border-slate-200/70 shadow-2xs">
                                            <span className="text-[10px] text-slate-500 font-medium block uppercase tracking-wide">Collected</span>
                                            <span className="text-base font-bold text-emerald-600 mt-0.5 block">
                                                GHS {targetPaidVal.toLocaleString('en-GH')}
                                            </span>
                                        </div>
                                        <div className="bg-white p-2.5 dem-rounded-lg border border-slate-200/70 shadow-2xs">
                                            <span className="text-[10px] text-slate-500 font-medium block uppercase tracking-wide">Avg Value</span>
                                            <span className="text-base font-bold text-slate-900 mt-0.5 block">
                                                GHS {avgVal.toLocaleString('en-GH')}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            )
                        })()}

                        {/* Included Spreadsheet Sheets Info */}
                        <div className="space-y-2.5">
                            <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block">
                                2. Spreadsheet Structure (2 Sheets Included)
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                <div className="bg-white border border-slate-200/90 p-3.5 dem-rounded-xl space-y-1.5 shadow-2xs">
                                    <div className="flex items-center justify-between">
                                        <div className="font-bold text-slate-900 flex items-center gap-2">
                                            <svg className="w-4 h-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                            </svg>
                                            <span>Sheet 1: Demographics Directory</span>
                                        </div>
                                        <span className="text-[10px] font-semibold px-2 py-0.5 bg-slate-100 text-slate-600 dem-rounded-md">
                                            24 Columns
                                        </span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 leading-relaxed">
                                        Detailed customer records: contact info, parsed areas, service types, onboarding dates & cohorts, contract economics, payment status, spending tiers, and satisfaction feedback.
                                    </p>
                                </div>

                                <div className="bg-white border border-slate-200/90 p-3.5 dem-rounded-xl space-y-1.5 shadow-2xs">
                                    <div className="flex items-center justify-between">
                                        <div className="font-bold text-slate-900 flex items-center gap-2">
                                            <svg className="w-4 h-4 text-demargo-orange" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                                            </svg>
                                            <span>Sheet 2: Demographic Insights</span>
                                        </div>
                                        <span className="text-[10px] font-semibold px-2 py-0.5 bg-orange-50 text-demargo-orange dem-rounded-md">
                                            6 Tables
                                        </span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 leading-relaxed">
                                        Executive KPIs, geographic customer breakdown (% share by area), service demand distribution, project lifecycle stages, and payment compliance analytics.
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Modal Action Buttons */}
                        <div className="flex flex-col sm:flex-row justify-between items-center gap-3 pt-3 border-t border-slate-100">
                            <div className="flex items-center gap-1.5 text-slate-400 text-xs">
                                <svg className="w-4 h-4 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                                </svg>
                                <span>Output: .xlsx (Excel 2016+)</span>
                            </div>
                            <div className="flex items-center gap-2.5 w-full sm:w-auto">
                                <button
                                    type="button"
                                    disabled={exporting}
                                    onClick={() => setShowExportModal(false)}
                                    className="dem-btn-cancel px-4 py-2.5 text-xs font-semibold uppercase tracking-wider flex-1 sm:flex-initial"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    disabled={exporting || (exportScope === 'filtered' ? sortedProjects.length === 0 : projectsWithCorrectBalance.length === 0)}
                                    onClick={() => handleExportDemographics()}
                                    className="dem-btn-download px-5 py-2.5 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 flex-1 sm:flex-initial shadow-sm"
                                >
                                    {exporting ? (
                                        <>
                                            <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white dem-rounded-full animate-spin" />
                                            <span style={{ color: '#ffffff' }}>Generating File...</span>
                                        </>
                                    ) : (
                                        <>
                                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.2">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                            </svg>
                                            <span style={{ color: '#ffffff' }}>Download Excel (.xlsx)</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete Confirmation Modal */}
            {deleteConfirm.show && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => !deleting && setDeleteConfirm({ show: false, id: null, name: '' })}>
                    <div className="bg-slate-900 border border-slate-700 p-6 max-w-sm w-full mx-4 rounded-lg shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="text-center">
                            <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-red-950/50 flex items-center justify-center">
                                <svg className="w-6 h-6 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                            </div>
                            <h3 className="text-white font-bold text-sm">Delete Project</h3>
                            <p className="text-slate-400 text-xs mt-2">Are you sure you want to permanently delete <span className="text-white font-semibold">{deleteConfirm.name}</span>? This action is irreversible.</p>
                        </div>
                        <div className="flex gap-3 mt-5">
                            <button
                                onClick={() => setDeleteConfirm({ show: false, id: null, name: '' })}
                                disabled={deleting}
                                className="flex-1 py-2.5 bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700 transition text-xs font-bold uppercase rounded disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={confirmDeleteProject}
                                disabled={deleting}
                                className="btn-delete-red allow-custom-colors flex-1 py-2.5 bg-red-600 text-white hover:bg-red-700 transition text-xs font-bold uppercase rounded-lg shadow-md disabled:opacity-50 cursor-pointer"
                            >
                                <span style={{ color: '#ffffff' }}>{deleting ? 'Deleting...' : 'Yes, Delete Project'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Payment Reminder Modal */}
            {showReminderModal && selectedProject && (
                <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => !sendingReminder && setShowReminderModal(false)}>
                    <div className="allow-custom-colors bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                            <div>
                                <h3 className="text-sm font-black uppercase tracking-wider text-black">Send Client Payment Reminder</h3>
                                <p className="text-[11px] text-slate-600">{selectedProject.clientName} • {selectedProject.clientPhone}</p>
                            </div>
                            <button type="button" onClick={() => setShowReminderModal(false)} className="text-slate-500 hover:text-black font-bold">✕</button>
                        </div>

                        <div className="space-y-3 text-xs">
                            <div>
                                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Communication Channel</label>
                                <select
                                    value={reminderChannel}
                                    onChange={(e) => setReminderChannel(e.target.value)}
                                    className="w-full bg-slate-50 border border-slate-300 text-black px-3 py-2 rounded"
                                >
                                    <option value="whatsapp">WhatsApp ({selectedProject.clientPhone || 'No Phone'})</option>
                                    <option value="email">Email ({selectedProject.clientEmail || 'No Email'})</option>
                                    <option value="copy">Copy Message to Clipboard</option>
                                    <option value="manual">Log Manual Reminder</option>
                                </select>
                            </div>

                            <div>
                                <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Editable Message Preview</label>
                                <textarea
                                    rows="9"
                                    value={reminderMessage}
                                    onChange={(e) => setReminderMessage(e.target.value)}
                                    className="w-full bg-slate-50 border border-slate-300 text-black p-3 rounded text-xs leading-relaxed"
                                />
                            </div>

                            {confirmDuplicateReminder && (
                                <div className="p-2.5 bg-amber-50 border border-amber-300 text-amber-900 text-[11px] rounded font-semibold">
                                    A reminder for this balance was already logged within the last 24 hours. Click send again to confirm intentional resend.
                                </div>
                            )}
                        </div>

                        <div className="flex gap-2 justify-end pt-2 border-t border-slate-200">
                            <button
                                type="button"
                                disabled={sendingReminder}
                                onClick={() => setShowReminderModal(false)}
                                className="px-4 py-2 border border-slate-300 text-slate-700 font-bold text-xs rounded hover:bg-slate-100"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={sendingReminder}
                                onClick={handleSendPaymentReminder}
                                className="px-4 py-2 bg-demargo-orange text-white font-black text-xs uppercase tracking-wider rounded hover:opacity-90 disabled:opacity-50"
                            >
                                {sendingReminder ? 'Logging...' : confirmDuplicateReminder ? 'Confirm Resend Reminder' : 'Send & Log Reminder'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Toast Notification */}
            {toast.show && (
                <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-lg shadow-lg text-xs font-bold uppercase tracking-wider flex items-center gap-2 animate-fade-in ${
                    toast.type === 'success' ? 'bg-emerald-900/90 text-emerald-300 border border-emerald-700' : 'bg-red-900/90 text-red-300 border border-red-700'
                }`}>
                    {toast.type === 'success' ? (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                    ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                    )}
                    {toast.message}
                </div>
            )}
        </main>
    )
}

export default AdminPanel
