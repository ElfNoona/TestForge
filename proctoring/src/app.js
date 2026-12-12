'use strict'

const express = require('express')
const cors = require('cors')
const securityHeaders = require('./middleware/securityheaders')

const healthRouter = require('./routes/health')
const sessionRouter = require('./routes/session')
const eventRouter = require('./routes/event')
const incidentRouter = require('./routes/incident')
const uploadRouter = require('./routes/upload')
const mediaRouter = require('./routes/media')
const internalRouter = require('./routes/internal')
const errorHandler = require('./middleware/error-handler')

const app = express()

// Trust the proxy (Vite/Nginx) so rate limiters use the real client IP instead of the proxy IP
app.set('trust proxy', 1)

app.use(cors())
app.use(express.json())

app.use(securityHeaders)

// Mount routes
app.use('/health', healthRouter)
app.use('/api/v1/health', healthRouter)

// Both public /api/v1 and internal prefixes are routed to corresponding files
app.use(sessionRouter)
app.use(eventRouter)
app.use(incidentRouter)
app.use(uploadRouter)
app.use(mediaRouter)
app.use(internalRouter)

// Global error handler
app.use(errorHandler)

module.exports = app
