const CONTRACTED_STAGES = new Set([
  'fabric',
  'production',
  'installation',
  'correction',
  'completed'
])

const THRESHOLD_GHS = 10000

const toDate = (value) => {
  if (!value) return null
  if (typeof value.toDate === 'function') {
    const date = value.toDate()
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (typeof value.seconds === 'number') {
    const date = new Date(value.seconds * 1000)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export const getProjectMonthKey = (value) => {
  if (!value) return null
  if (typeof value === 'string') {
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-\d{2}/)
    if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}`
  }
  const date = toDate(value)
  if (!date) return null
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

export const formatProjectMonth = (monthKey) => {
  const match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/)
  if (!match) return 'Unknown month'
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1)
  return date.toLocaleDateString('en-GH', { month: 'long', year: 'numeric' })
}

const getClientKey = (project, index) => {
  const email = String(project.clientEmail || '').trim().toLowerCase()
  if (email && !['n/a', 'na', 'none'].includes(email)) return `email:${email}`
  const phone = String(project.clientPhone || '').replace(/\D/g, '')
  if (phone) return `phone:${phone}`
  const name = String(project.clientName || '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (name && !['n/a', 'na', 'none'].includes(name)) return `name:${name}`
  return `project:${project.id || index}`
}

export const isContractedProject = (project) => {
  if (!project) return false
  const status = String(project.status || '').toLowerCase()
  const estimateStatus = String(project.estimateStatus || '').toLowerCase()
  if (['cancelled', 'rejected'].includes(status) || estimateStatus === 'declined') return false
  return project.estimateApproved === true || estimateStatus === 'approved' || CONTRACTED_STAGES.has(status)
}

const projectValue = (project) => {
  const amount = Number(project.totalAmount)
  return Number.isFinite(amount) && amount > 0 ? amount : null
}

const collectClientGroups = (projects) => {
  const groups = new Map()
  projects.forEach((project, index) => {
    const key = getClientKey(project, index)
    let group = groups.get(key)
    if (!group) {
      group = {
        clientName: project.clientName || 'Unnamed client',
        clientEmail: project.clientEmail || '',
        clientPhone: project.clientPhone || '',
        projectCount: 0,
        pricedProjectCount: 0,
        totalValue: 0,
        projects: []
      }
      groups.set(key, group)
    }

    group.projectCount += 1
    const value = projectValue(project)
    if (value !== null) {
      group.pricedProjectCount += 1
      group.totalValue += value
    }
    group.projects.push(project)
  })
  return groups
}

const sortByValue = (a, b) => projectValue(b) - projectValue(a)

export const buildClientAnalytics = (projects = [], selectedMonth = 'all') => {
  const contractedProjects = projects.filter(isContractedProject)
  const historyGroups = collectClientGroups(contractedProjects)
  const datedProjects = contractedProjects
    .map((project) => ({ project, monthKey: getProjectMonthKey(project.createdAt) }))
    .filter((entry) => entry.monthKey)
  const monthKeys = [...new Set(datedProjects.map((entry) => entry.monthKey))].sort().reverse()
  const monthProjects = datedProjects
    .filter((entry) => selectedMonth === 'all' || entry.monthKey === selectedMonth)
    .map((entry) => entry.project)

  const highValueProjects = monthProjects
    .filter((project) => projectValue(project) !== null && projectValue(project) > THRESHOLD_GHS)
    .sort(sortByValue)
  const lowValueProjects = monthProjects
    .filter((project) => projectValue(project) !== null && projectValue(project) < THRESHOLD_GHS)
    .sort(sortByValue)
  const exactThresholdProjects = monthProjects
    .filter((project) => projectValue(project) === THRESHOLD_GHS)

  const highValueClients = collectClientGroups(highValueProjects).size
  const lowValueClients = collectClientGroups(lowValueProjects).size
  const exactThresholdClients = collectClientGroups(exactThresholdProjects).size
  const repeatClients = [...historyGroups.values()]
    .filter((client) => client.projectCount >= 2)
    .sort((a, b) => b.projectCount - a.projectCount || b.totalValue - a.totalValue)

  return {
    threshold: THRESHOLD_GHS,
    monthKeys,
    selectedMonth,
    monthProjectCount: monthProjects.length,
    monthClientCount: collectClientGroups(monthProjects).size,
    highValueProjects,
    highValueClients,
    lowValueProjects,
    lowValueClients,
    exactThresholdProjects,
    exactThresholdClients,
    unpricedProjectCount: monthProjects.filter((project) => projectValue(project) === null).length,
    repeatClients,
    repeatClientCount: repeatClients.length,
    missingDateCount: contractedProjects.length - datedProjects.length,
    contractedProjectCount: contractedProjects.length
  }
}
