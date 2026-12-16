import * as XLSX from 'xlsx'
import { OFFICIAL_STAGES, roundCurrency } from '../../lib/projectWorkflowEngine.js'
import { formatDate } from './exportCustomerDemographics'

const STAGE_LABEL_MAP = Object.fromEntries(OFFICIAL_STAGES.map((s) => [s.key, s.label]))

/**
 * Generate Director-only Financial Verification & Project Approvals Excel Workbook (.xlsx).
 * Applies whatever filter is currently active in the Director dashboard.
 */
export const downloadDirectorFinancialReportExcel = (records = [], options = {}) => {
  if (!records || records.length === 0) {
    throw new Error('No project payment records match the current filter to export.')
  }

  const { filterLabel = 'ALL_PROJECTS', summary = null } = options
  const now = new Date()
  const dateStr = now.toISOString().split('T')[0]
  const timestampStr =
    now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ' ' +
    now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

  const rows = records.map((item) => {
    const fin = item.financials || {}
    const op = item.operational || {}
    const elig = item.eligibility || {}

    return {
      'Project Reference': item.projectReference || item.id || 'N/A',
      'Client Name': item.clientName || 'N/A',
      'Client Phone': item.clientPhone || 'N/A',
      'Project Title': item.projectTitle || 'N/A',
      'Project Location': item.serviceAddress || 'N/A',
      'Approved Project Value (GHS)': roundCurrency(fin.approvedProjectValue || 0),
      'Total Amount Received (GHS)': roundCurrency(fin.totalAmountReceived || 0),
      'Outstanding Balance (GHS)': roundCurrency(fin.outstandingBalance || 0),
      'Payment Due Date': fin.paymentDueDate || 'Not Set',
      'Installation Completion Status': op.label || (item.installationCompleted ? 'Installation finished' : 'Not started'),
      'Official Lifecycle Stage': STAGE_LABEL_MAP[item.status] || item.status || 'Unknown',
      'Financial Status': fin.financialStatusLabel || 'Unknown',
      'Approval Status': elig.approvalStatus || item.finalApprovalStatus || 'not_ready',
      'Approved By': item.approvedBy?.name || item.approvedBy?.email || 'N/A',
      'Approval Date': item.approvedAt ? formatDate(item.approvedAt) : 'N/A',
      'Official Completion Date': item.officialCompletionDate ? formatDate(item.officialCompletionDate) : 'N/A'
    }
  })

  const totalApproved = rows.reduce((s, r) => s + (Number(r['Approved Project Value (GHS)']) || 0), 0)
  const totalReceived = rows.reduce((s, r) => s + (Number(r['Total Amount Received (GHS)']) || 0), 0)
  const totalOutstanding = rows.reduce((s, r) => s + (Number(r['Outstanding Balance (GHS)']) || 0), 0)

  const summarySheetRows = [
    ['DEMARGO INTERIOR CONTRACTORS — DIRECTOR FINANCIAL VERIFICATION REPORT'],
    [`Generated On: ${timestampStr}`, `Filter Applied: ${filterLabel}`],
    [],
    ['FILTERED DATASET TOTALS', 'Value', 'Unit'],
    ['Projects Included in Export', rows.length, 'Projects'],
    ['Combined Approved Project Value', roundCurrency(totalApproved), 'GHS'],
    ['Combined Amount Received', roundCurrency(totalReceived), 'GHS'],
    ['Combined Outstanding Balance', roundCurrency(totalOutstanding), 'GHS'],
    ...(summary
      ? [
          [],
          ['GLOBAL DIRECTOR PORTFOLIO KPIs', 'Value', 'Unit'],
          ['Total Payments Received (Portfolio)', roundCurrency(summary.totalPaymentsReceived), 'GHS'],
          ['Total Outstanding Balance (Receivable)', roundCurrency(summary.totalOutstandingBalance), 'GHS'],
          ['Installations Finished — Payment Outstanding', summary.finishedOutstandingCount, 'Projects'],
          ['Payments Due', summary.paymentsDueCount, 'Projects'],
          ['Overdue Payments', summary.overduePaymentsCount, 'Projects'],
          ['Fully Paid — Installation In Progress', summary.fullyPaidInProgressCount, 'Projects'],
          ['Awaiting Director Approval', summary.awaitingApprovalCount, 'Projects'],
          ['Approved & Completed', summary.approvedCompletedCount, 'Projects']
        ]
      : [])
  ]

  const wb = XLSX.utils.book_new()
  const wsRecords = XLSX.utils.json_to_sheet(rows)
  wsRecords['!cols'] = [
    { wch: 22 },
    { wch: 22 },
    { wch: 16 },
    { wch: 28 },
    { wch: 26 },
    { wch: 24 },
    { wch: 24 },
    { wch: 22 },
    { wch: 16 },
    { wch: 28 },
    { wch: 22 },
    { wch: 30 },
    { wch: 26 },
    { wch: 22 },
    { wch: 16 },
    { wch: 20 }
  ]

  const wsSummary = XLSX.utils.aoa_to_sheet(summarySheetRows)
  wsSummary['!cols'] = [{ wch: 42 }, { wch: 22 }, { wch: 14 }]

  XLSX.utils.book_append_sheet(wb, wsRecords, 'Project Payment Records')
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Executive Summary')

  const safeFilter = String(filterLabel || 'ALL').replace(/[^a-zA-Z0-9_-]/g, '_')
  const fileName = `Demargo_Director_Financial_Report_${safeFilter}_${dateStr}.xlsx`
  XLSX.writeFile(wb, fileName)

  return { fileName, recordCount: rows.length }
}
