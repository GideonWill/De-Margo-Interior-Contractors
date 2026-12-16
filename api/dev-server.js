import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import { handleWorkflowHttpRequest } from './project-workflow.js'
import { handleAdminLoginRequest } from './admin-login.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
dotenv.config({ path: path.join(__dirname, '..', '.env.local') })
dotenv.config({ path: path.join(__dirname, '..', '.env') })

const app = express()
const PORT = process.env.PORT || 3000

app.use(cors())
app.use(express.json({ limit: '2mb' }))

app.all('/api/project-workflow', handleWorkflowHttpRequest)
app.all('/api/admin-login', handleAdminLoginRequest)

// Mount /api/chat gracefully when GEMINI_API_KEY is configured
app.post('/api/chat', async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    return res.status(200).json({
      reply: 'The assistant is not configured locally yet (missing GEMINI_API_KEY). Please call 0546478040 or email info@demargointerior.com.'
    })
  }
  try {
    const { default: chatApp } = await import('./chat.js')
    return chatApp(req, res)
  } catch (err) {
    console.error('[dev-server] Chat route error:', err)
    return res.status(500).json({ error: 'Chat handler failed.' })
  }
})

app.listen(PORT, () => {
  console.log(`Demargo local API server running on http://localhost:${PORT}`)
})
