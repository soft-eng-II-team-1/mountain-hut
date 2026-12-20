import crypto from 'node:crypto';

import { prisma } from '../../prisma.client.ts';
import { OVERDUE_STAGE_HOURS } from '../services/overdueHikeEmail.js';
import { runSerializable } from './transaction.js';

//error with a code that the routes translates into an HTTP status
export class HikeError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

const concurrentUpdate = () =>
    new HikeError('CONCURRENT_UPDATE', 'The hikes are being modified by someone else, please try again');

// Hiker data the staff needs to monitor a hike (contacts in case the hiker does not come back)
const hikerSelect = {
    user_id: true,
    name: true,
    surname: true,
    email: true,
    phone: true,
    emergency_contact: true,
};

const peopleSelect = { name: true, surname: true, phone: true };

const toPeopleRows = people => people.map(person => ({
    id: crypto.randomUUID(),
    name: person.name,
    surname: person.surname,
    phone: person.phone ?? null,
}));

const checkCompanionCount = (partySize, people) => {
    if (people.length > partySize - 1) {
        throw new HikeError('INVALID_PARTY', 'The number of companions cannot exceed party_size - 1');
    }
};

const checkDepartureTime = (start) => {
    if (start <= new Date()) {
        throw new HikeError('HIKE_STARTED', 'Party information can be saved only before the hike starts');
    }
};

// Shape returned to the client: hike information + the hiker on it
const toHikeResponse = (hike) => ({
    hike_id: hike.hike_id,
    destination: hike.destination,
    route: hike.route,
    waypoints: hike.waypoints,
    date_time_start: hike.date_time_start,
    date_time_end: hike.date_time_end,
    hiker: hike.hiker,
    party_size: hike.party_size,
    people: hike.people,
});

// Shape returned to the hiker for his own hike (MH-22)
const toOwnHikeResponse = (hike) => ({
    hike_id: hike.hike_id,
    destination: hike.destination,
    route: hike.route,
    waypoints: hike.waypoints,
    date_time_start: hike.date_time_start,
    date_time_end: hike.date_time_end,
    completed: hike.completed,
    started: hike.date_time_start <= new Date(),
    party_size: hike.party_size,
    people: hike.people,
});

class HikeDAO {
    async createHike(hikerId, destination, route, waypoints, dateTimeStart, dateTimeEnd, { partySize, people = [] } = {}) {
        const newHikeId = crypto.randomUUID();
        const start = new Date(dateTimeStart);
        const end = new Date(dateTimeEnd);

        return runSerializable(async (tx) => {
            if (people.length > 0 && partySize === undefined) {
                throw new HikeError('INVALID_PARTY', 'party_size is required when companion details are provided');
            }
            // The schema defaults to 1; it cannot distinguish an omitted size from a solo hike.
            checkCompanionCount(partySize ?? 1, people);

            const overlappingHike = await tx.hike.findFirst({
                where: {
                    hiker_id: hikerId,
                    date_time_start: { lt: end },
                    date_time_end: { gt: start },
                    completed: false,
                },
                select: { hike_id: true },
            });

            if (overlappingHike) {
                throw new HikeError('HIKE_OVERLAP', 'The hike overlaps with an existing hike of the hiker');
            }

            checkDepartureTime(start);
            const hike = await tx.hike.create({
                data: {
                    hike_id: newHikeId,
                    hiker_id: hikerId,
                    destination,
                    route,
                    waypoints,
                    date_time_start: start,
                    date_time_end: end,
                    completed: false,
                    ...(partySize === undefined ? {} : { party_size: partySize }),
                    people: { create: toPeopleRows(people) },
                },
                include: { people: { select: peopleSelect } },
            });
            checkDepartureTime(start);
            return hike;
        }, concurrentUpdate);
    }

    // MH-23: omitted fields stay unchanged; a supplied people array replaces all known companions.
    async updateParty(hikeId, hikerId, { partySize, people }) {
        return runSerializable(async tx => {
            const hike = await tx.hike.findFirst({
                where: { hike_id: hikeId, hiker_id: hikerId },
                include: { people: { select: peopleSelect } },
            });
            if (!hike) {
                throw new HikeError('NOT_FOUND', 'Hike not found');
            }
            if (hike.completed) {
                throw new HikeError('ALREADY_COMPLETED', 'Hike already completed');
            }
            checkDepartureTime(hike.date_time_start);

            const effectiveSize = partySize ?? hike.party_size;
            checkCompanionCount(effectiveSize, people ?? hike.people);

            // Updating the parent also serializes companion-only changes with cancellation/completion.
            const { count } = await tx.hike.updateMany({
                where: {
                    hike_id: hikeId, hiker_id: hikerId, completed: false,
                    date_time_start: { gt: new Date() },
                },
                data: { party_size: effectiveSize },
            });
            checkDepartureTime(hike.date_time_start);
            if (count === 0) throw concurrentUpdate();

            if (people !== undefined) {
                await tx.hike_people.deleteMany({ where: { hike_id: hikeId } });
                if (people.length > 0) {
                    await tx.hike_people.createMany({
                        data: toPeopleRows(people).map(person => ({ ...person, hike_id: hikeId })),
                    });
                }
            }

            const updated = await tx.hike.findUnique({
                where: { hike_id: hikeId },
                include: { people: { select: peopleSelect } },
            });
            checkDepartureTime(hike.date_time_start);
            return toOwnHikeResponse(updated);
        }, concurrentUpdate);
    }

    async getPopularHikes() {
        return prisma.popular_hike.findMany({
            orderBy: { destination: 'asc' },
        });
    }
  
    //MH-21: hikes already started and not completed yet, i.e. the hiker is currently on the hike
    //(hikes planned for later are excluded). Ordered by expected return time,
    //so the hikers that should be back first are on top
    async getActiveHikes() {
        const hikes = await prisma.hike.findMany({
            where: { completed: false, date_time_start: { lte: new Date() } },
            include: { hiker: { select: hikerSelect }, people: { select: peopleSelect } },
            orderBy: [{ date_time_end: 'asc' }, { date_time_start: 'asc' }],
        });
        return hikes.map(toHikeResponse);
    }

    // MH-25: overdue status comes from the expected return time, independently of notifications.
    async getOverdueHikes() {
        const now = new Date();
        const hikes = await prisma.hike.findMany({
            where: {
                completed: false,
                date_time_start: { lte: now },
                date_time_end: { lt: now },
            },
            include: {
                hiker: { select: { ...hikerSelect, notes: true } },
                people: { select: { name: true, surname: true, phone: true } },
            },
            orderBy: [{ date_time_end: 'asc' }, { date_time_start: 'asc' }],
        });
        return hikes.map(hike => ({
            ...toHikeResponse(hike),
            party_size: hike.party_size,
            people: hike.people,
        }));
    }

    async getUnreadNotifications() {
        return prisma.hike_notification.findMany({
            where: { read_at: null },
            select: {
                notification_id: true,
                stage: true,
                created_at: true,
                email_sent_at: true,
                read_at: true,
                hike: {
                    select: {
                        hike_id: true,
                        destination: true,
                        route: true,
                        date_time_start: true,
                        date_time_end: true,
                        completed: true,
                        hiker: {
                            select: {
                                name: true,
                                surname: true,
                            },
                        },
                    },
                },
            },
            orderBy: { created_at: 'desc' },
        });
    }

    async markNotificationRead(notificationId) {
        await prisma.hike_notification.updateMany({
            where: { notification_id: notificationId, read_at: null },
            data: { read_at: new Date() },
        });

        return prisma.hike_notification.findUnique({
            where: { notification_id: notificationId },
            select: { notification_id: true, read_at: true },
        });
    }

    //MH-22: current hike of the hiker, i.e. his first hike not completed yet (already started or planned
    //for later, so that it can also be cancelled before it starts). null if there is none
    async getCurrentHike(hikerId) {
        const hike = await prisma.hike.findFirst({
            where: { hiker_id: hikerId, completed: false },
            include: { people: { select: peopleSelect } },
            orderBy: [{ date_time_start: 'asc' }, { date_time_end: 'asc' }],
        });
        return hike ? toOwnHikeResponse(hike) : null;
    }

    //MH-22: the hiker confirms the safe arrival (completed = true), so no follow-up action is needed.
    //If the hike has not started yet, completing it means it has been cancelled
    async completeHike(hikeId, hikerId) {
        const completedAt = new Date();
        const result = await prisma.$transaction(async (tx) => {
            //conditional update: only an own hike not completed yet, so two concurrent confirmations cannot both succeed
            const { count } = await tx.hike.updateMany({
                where: { hike_id: hikeId, hiker_id: hikerId, completed: false },
                data: { completed: true },
            });

            if (count === 0) {
                return {
                    completed: false,
                    hike: await tx.hike.findUnique({ where: { hike_id: hikeId } }),
                };
            }

            const hike = await tx.hike.findUnique({
                where: { hike_id: hikeId },
                include: { people: { select: peopleSelect } },
            });
            if (!hike) {
                throw new HikeError('NOT_FOUND', 'Hike not found');
            }

            if (hike.date_time_start <= completedAt) {
                const overdueNotification = await tx.hike_notification.findFirst({
                    where: {
                        hike_id: hikeId,
                        stage: { in: Object.keys(OVERDUE_STAGE_HOURS) },
                        email_sent_at: { not: null },
                    },
                    select: { notification_id: true },
                });

                if (overdueNotification) {
                    await tx.hike_notification.upsert({
                        where: {
                            hike_id_stage: {
                                hike_id: hikeId,
                                stage: 'returned',
                            },
                        },
                        create: {
                            notification_id: crypto.randomUUID(),
                            hike_id: hikeId,
                            stage: 'returned',
                        },
                        update: {},
                    });
                }
            }

            return { completed: true, hike };
        });

        if (!result.completed) {
            const hike = result.hike;
            //a hike of another hiker is reported as not found, so the client cannot find out the hikes of others
            if (!hike || hike.hiker_id !== hikerId) {
                throw new HikeError('NOT_FOUND', 'Hike not found');
            }
            throw new HikeError('ALREADY_COMPLETED', 'Hike already completed');
        }

        const hike = toOwnHikeResponse(result.hike);
        return { ...hike, cancelled: !hike.started };
    }
}

export default HikeDAO;
