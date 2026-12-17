import express from 'express';

import { body, param } from 'express-validator';

import HikeDAO, { HikeError } from '../dao/HikeDAO.js';
import { isEmployee, isHiker, isStaff } from '../middlewares/auth.js';
import validateRequest from '../middlewares/validateParams.js';

const router = express.Router();
const hikeDao = new HikeDAO();

const isZonedDateTime = (value) =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value);

const hikePostRules = [
    body('destination').isString().trim().notEmpty().withMessage('destination must be a string'),
    body('route').isString().trim().notEmpty().withMessage('route must be a string'),
    body('waypoints').isArray().withMessage('waypoints must be an array'),
    body('waypoints.*').isString().trim().withMessage('each waypoint must be a string'),
    body('date_time_start').isISO8601({ strict: true, strictSeparator: true }).withMessage('date_time_start must be a valid ISO 8601 date-time')
        .bail().custom(isZonedDateTime).withMessage('date_time_start must include a time and timezone')
        .bail().custom((value) => {
            const now = new Date();
            return new Date(value) > now;
        }).withMessage('date_time_start must be in the future'),
    body('date_time_end').isISO8601({ strict: true, strictSeparator: true }).withMessage('date_time_end must be a valid ISO 8601 date-time')
        .bail().custom(isZonedDateTime).withMessage('date_time_end must include a time and timezone')
        .bail().custom((value) => {
            const now = new Date();
            return new Date(value) > now;
        }).withMessage('date_time_end must be in the future')
        .bail().custom((value, { req }) => {
            const start = new Date(req.body.date_time_start);
            return Number.isNaN(start.getTime()) || new Date(value) > start;
        }).withMessage('date_time_end must be after date_time_start'),
];

// POST /api/hikes
// As a hiker I want to register my planned hike before departure So that the hut has information that can be used if I do not return as expected
router.post('/', isHiker, hikePostRules, validateRequest, async (req, res, next) => {
    try {
        const { user_id } = req.user;
        const { destination, route, waypoints, date_time_start, date_time_end } = req.body;

        const hike = await hikeDao.createHike(user_id, destination, route, waypoints, date_time_start, date_time_end);
        return res.status(201).json(hike);
    } catch (err) {
        if (err instanceof HikeError) {
            return res.status(409).json({ error: err.message });
        }
        return next(err);
    }
});

// GET /api/hikes/popular
// Predefined/popular hikes the hiker can pick from when registering a hike
router.get('/popular', isHiker, async (req, res, next) => {
    try {
        const popularHikes = await hikeDao.getPopularHikes();
        return res.status(200).json(popularHikes);
    } catch (err) {
        return next(err);
    }
});

const hikeIdParam = param('hikeId').isUUID().withMessage('hikeId must be a valid UUID');
const notificationIdParam = param('notificationId').isUUID().withMessage('notificationId must be a valid UUID');

//HTTP status of each hike error code
const HIKE_ERROR_STATUS = {
    NOT_FOUND: 404,
    ALREADY_COMPLETED: 409,
};

// GET /api/hikes/notifications
// Returns unread hike alerts and safe-return notifications to staff.
router.get('/notifications', isStaff, async (req, res, next) => {
    try {
        const notifications = await hikeDao.getUnreadNotifications();
        return res.status(200).json(notifications);
    } catch (err) {
        return next(err);
    }
});

// PATCH /api/hikes/notifications/:notificationId/read
router.patch('/notifications/:notificationId/read', isStaff, notificationIdParam, validateRequest, async (req, res, next) => {
    try {
        const notification = await hikeDao.markNotificationRead(req.params.notificationId);
        if (!notification) {
            return res.status(404).json({ error: 'Notification not found' });
        }
        return res.status(200).json(notification);
    } catch (err) {
        return next(err);
    }
});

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
