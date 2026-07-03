// src/api/middleware/errorHandler.js
// Global error handler - tangkap semua error yang terjadi

const logger = require('../../services/logger');
const config = require('../../config/env');

function errorHandler(err, req, res, next) {
  logger.error('Unhandled error', {
    error: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
  });

  // Di production, jangan expose stack trace
  const response = {
    status: 'error',
    error: err.message || 'Internal server error',
    code: err.code || 'INTERNAL_ERROR',
  };

  if (config.env === 'development') {
    response.stack = err.stack;
  }

  res.status(err.statusCode || 500).json(response);
}

module.exports = errorHandler;
