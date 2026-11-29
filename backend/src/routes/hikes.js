import express from 'express';

import { param } from 'express-validator';

import HikeDAO, { HikeError } from '../dao/HikeDAO.js';
import { isEmployee, isHiker } from '../middlewares/auth.js';
import validateRequest from '../middlewares/validateParams.js';

const router = express.Router();
const hikeDao = new HikeDAO();

const hikeIdParam = param('hikeId').isUUID().withMessage('hikeId must be a valid UUID');

//HTTP status of each hike error code
const HIKE_ERROR_STATUS = {
    NOT_FOUND: 404,
    ALREADY_COMPLETED: 409,
};

// GET /api/hikes/active
//MH-21: an employee sees all the hikers currently on a hike (started and completed = false),
//with destination, route, intermediate passage points and expected return time (date_time_end)
router.get('/active', isEmployee, async (req, res, next) => {
    try {
        const hikes = await hikeDao.getActiveHikes();
        return res.status(200).json(hikes);
    } catch (err) {
        return next(err);
    }
});

// GET /api/hikes/current
//MH-22: the logged hiker gets his current hike (first one not completed yet, started or not), null if none
router.get('/current', isHiker, async (req, res, next) => {
    try {
        const hike = await hikeDao.getCurrentHike(req.user.user_id);
        return res.status(200).json(hike);
    } catch (err) {
        return next(err);
    }
});

// PATCH /api/hikes/:hikeId/complete
//MH-22: the hiker confirms the safe arrival, so the hut knows no follow-up action is required.
//A hike not started yet can be completed too: it means it has been cancelled
router.patch('/:hikeId/complete', isHiker, hikeIdParam, validateRequest, async (req, res, next) => {
    try {
        const hike = await hikeDao.completeHike(req.params.hikeId, req.user.user_id);
        return res.status(200).json(hike);
    } catch (err) {
        if (err instanceof HikeError) {
            return res.status(HIKE_ERROR_STATUS[err.code]).json({ error: err.message });
        }
        return next(err);
    }
});

export default router;
