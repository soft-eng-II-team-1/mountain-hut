import crypto from 'node:crypto';

import { prisma } from '../../prisma.client.ts';
import { sendEmail } from '../config/mailer.js';
import { buildHikeNotificationEmail, OVERDUE_STAGE_HOURS } from './overdueHikeEmail.js';

const HOUR_MS = 60 * 60 * 1000;
export const OVERDUE_HIKE_CHECK_INTERVAL_MS = 60 * 1000;

let isProcessing = false;
let workerTimer;

const hikeEmailInclude = {
    hiker: {
        select: {
            name: true,
            surname: true,
            email: true,
            phone: true,
            emergency_contact: true,
        },
    },
    people: {
        select: {
            name: true,
            surname: true,
            phone: true,
        },
    },
};

const errorMessage = (error) => error instanceof Error ? error.message : String(error);

async function sendStageNotification(hike, stage, wardenEmails, logger, returnedAt) {
    const notification = await prisma.hike_notification.upsert({
        where: {
            hike_id_stage: {
                hike_id: hike.hike_id,
                stage,
            },
        },
        create: {
            notification_id: crypto.randomUUID(),
            hike_id: hike.hike_id,
            stage,
        },
        update: {},
    });

    if (notification.email_sent_at) {
        return false;
    }

    await prisma.hike_notification.update({
        where: { notification_id: notification.notification_id },
        data: {
            attempts: { increment: 1 },
            last_error: null,
        },
    });

    const email = buildHikeNotificationEmail(hike, stage, returnedAt);
    try {
        await sendEmail(wardenEmails.join(', '), email.subject, email.text, email.html);
    } catch (error) {
        await prisma.hike_notification.update({
            where: { notification_id: notification.notification_id },
            data: { last_error: errorMessage(error) },
        });
        logger.error(`Could not send ${stage} notification for hike ${hike.hike_id}`, error);
        return false;
    }

    await prisma.hike_notification.update({
        where: { notification_id: notification.notification_id },
        data: {
            email_sent_at: new Date(),
            last_error: null,
        },
    });
    return true;
}

export async function processOverdueHikes({ now = new Date(), logger = console } = {}) {
    if (isProcessing) {
        return 0;
    }

    isProcessing = true;
    try {
        const earliestOverdueAt = new Date(now.getTime() - OVERDUE_STAGE_HOURS.overdue_2_hours * HOUR_MS);
        const hikes = await prisma.hike.findMany({
            where: {
                completed: false,
                date_time_start: { lte: now },
                date_time_end: { lte: earliestOverdueAt },
            },
            include: hikeEmailInclude,
        });

        const pendingReturnedNotifications = await prisma.hike_notification.findMany({
            where: {
                stage: 'returned',
                email_sent_at: null,
            },
            include: {
                hike: { include: hikeEmailInclude },
            },
            orderBy: { created_at: 'asc' },
        });

        if (hikes.length === 0 && pendingReturnedNotifications.length === 0) {
            return 0;
        }

        const wardens = await prisma.user.findMany({
            where: { role: 'warden' },
            select: { email: true },
        });
        if (wardens.length === 0) {
            throw new Error('Cannot send hike notification emails: no warden email addresses are configured');
        }
        const wardenEmails = wardens.map(({ email }) => email);

        let sentCount = 0;
        for (const hike of hikes) {
            for (const [stage, hours] of Object.entries(OVERDUE_STAGE_HOURS)) {
                const stageDueAt = new Date(hike.date_time_end.getTime() + hours * HOUR_MS);
                if (stageDueAt > now) {
                    continue;
                }

                const stillActive = await prisma.hike.findFirst({
                    where: { hike_id: hike.hike_id, completed: false },
                    select: { hike_id: true },
                });
                if (!stillActive) {
                    break;
                }

                if (await sendStageNotification(hike, stage, wardenEmails, logger)) {
                    sentCount += 1;
                }
            }
        }

        for (const notification of pendingReturnedNotifications) {
            if (await sendStageNotification(
                notification.hike,
                notification.stage,
                wardenEmails,
                logger,
                notification.created_at,
            )) {
                sentCount += 1;
            }
        }
        return sentCount;
    } finally {
        isProcessing = false;
    }
}

export function startOverdueHikeWorker({ intervalMs = OVERDUE_HIKE_CHECK_INTERVAL_MS, logger = console } = {}) {
    if (workerTimer) {
        throw new Error('The overdue hike worker is already running');
    }
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
        throw new RangeError('The overdue hike worker interval must be a positive number');
    }

    const run = async () => {
        try {
            const sentCount = await processOverdueHikes({ logger });
            if (sentCount > 0) {
                logger.info(`Sent ${sentCount} hike notification email(s)`);
            }
        } catch (error) {
            logger.error('Hike notification worker failed', error);
        }
    };

    workerTimer = setInterval(() => {
        void run();
    }, intervalMs);
    workerTimer.unref?.();
    void run();

    return () => {
        clearInterval(workerTimer);
        workerTimer = undefined;
    };
}