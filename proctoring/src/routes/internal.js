'use strict'

const express = require('express')
const { Router } = express
const db = require('../db')
const mediaService = require('../services/media.service')
const { requireInternalAuth } = require('../middleware/auth')
const { MEDIA_STATES } = require('../config/constants')

const router = Router()

/**
 * DELETE /internal/assessments/:assessmentId/media
 * Internal endpoint to completely wipe proctoring media for an assessment reset.
 */
router.delete('/internal/assessments/:assessmentId/media', requireInternalAuth, async (req, res, next) => {
  try {
    const { assessmentId } = req.params;
    
    // Find all media for this assessment
    const query = `
      SELECT m.id, m.storage_key 
      FROM proctoring_media m
      JOIN proctoring_sessions s ON m.proctoring_session_id = s.id
      WHERE s.assessment_id = $1 AND m.status != $2
    `;
    const resMedia = await db.query(query, [assessmentId, MEDIA_STATES.DELETED]);
    
    let deletedCount = 0;
    const failedKeys = [];
    
    for (const row of resMedia.rows) {
      try {
        console.log(`[internal-reset] Deleting object: ${row.storage_key}`);
        await mediaService.storageAdapter.deleteObject(row.storage_key);
        // We do NOT delete the DB record here; the backend coordinates that via cascade
        // or direct deletion. We only mark it DELETED just in case, but we don't have to
        // because the backend will delete the entire row later.
        // Let's mark it DELETED for safety during this transition.
        await db.query(`UPDATE proctoring_media SET status = $1 WHERE id = $2`, [MEDIA_STATES.DELETED, row.id]);
        deletedCount++;
      } catch (e) {
        // "A subsequent retry must tolerate already-deleted physical objects and continue."
        // If the error says not found, treat as success.
        // For LocalStorageAdapter, unlink throws ENOENT if not found.
        if (e.code === 'ENOENT' || e.name === 'NotFound') {
          await db.query(`UPDATE proctoring_media SET status = $1 WHERE id = $2`, [MEDIA_STATES.DELETED, row.id]);
          deletedCount++;
        } else {
          console.error(`[internal-reset] Failed to delete ${row.storage_key}:`, e);
          failedKeys.push(row.storage_key);
        }
      }
    }
    
    if (failedKeys.length > 0) {
      return res.status(500).json({ error: 'Failed to delete some physical media objects', failedKeys });
    }
    
    res.json({ success: true, deletedCount });
  } catch (err) { next(err) }
});

/**
 * DELETE /internal/database/media
 * Internal endpoint to completely wipe ALL proctoring media for a global database reset.
 */
router.delete('/internal/database/media', requireInternalAuth, async (req, res, next) => {
  try {
    // Find ALL media in the database
    const query = `
      SELECT id, storage_key 
      FROM proctoring_media 
      WHERE status != $1
    `;
    const resMedia = await db.query(query, [MEDIA_STATES.DELETED]);
    
    let deletedCount = 0;
    const failedKeys = [];
    
    for (const row of resMedia.rows) {
      try {
        console.log(`[internal-global-reset] Deleting object: ${row.storage_key}`);
        await mediaService.storageAdapter.deleteObject(row.storage_key);
        await db.query(`UPDATE proctoring_media SET status = $1 WHERE id = $2`, [MEDIA_STATES.DELETED, row.id]);
        deletedCount++;
      } catch (e) {
        if (e.code === 'ENOENT' || e.name === 'NotFound') {
          await db.query(`UPDATE proctoring_media SET status = $1 WHERE id = $2`, [MEDIA_STATES.DELETED, row.id]);
          deletedCount++;
        } else {
          console.error(`[internal-global-reset] Failed to delete ${row.storage_key}:`, e);
          failedKeys.push(row.storage_key);
        }
      }
    }
    
    if (failedKeys.length > 0) {
      return res.status(500).json({ error: 'Failed to delete some physical media objects globally', failedKeys });
    }
    
    res.json({ success: true, deletedCount });
  } catch (err) { next(err) }
});

module.exports = router;
