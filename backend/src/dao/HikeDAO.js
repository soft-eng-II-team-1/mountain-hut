import crypto from 'node:crypto';

import { prisma } from '../../prisma.client.ts';
import { runSerializable } from './transaction.js';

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

// Shape returned to the client: hike information + the hiker on it
const toHikeResponse = (hike) => ({
    hike_id: hike.hike_id,
    destination: hike.destination,
    route: hike.route,
    waypoints: hike.waypoints,
    date_time_start: hike.date_time_start,
    date_time_end: hike.date_time_end,
    hiker: hike.hiker,
});

class HikeDAO {
    async createHike(hikerId, destination, route, waypoints, dateTimeStart, dateTimeEnd) {
        const newHikeId = crypto.randomUUID();
        const start = new Date(dateTimeStart);
        const end = new Date(dateTimeEnd);

        return runSerializable(async (tx) => {
            const overlappingHike = await tx.hike.findFirst({
                where: {
                    hiker_id: hikerId,
                    date_time_start: { lt: end },
                    date_time_end: { gt: start },
                },
                select: { hike_id: true },
            });

            if (overlappingHike) {
                throw new HikeError('HIKE_OVERLAP', 'The hike overlaps with an existing hike of the hiker');
            }

            return tx.hike.create({
                data: {
                    hike_id: newHikeId,
                    hiker_id: hikerId,
                    destination,
                    route,
                    waypoints,
                    date_time_start: start,
                    date_time_end: end,
                    completed: false,
                },
            });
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
            include: { hiker: { select: hikerSelect } },
            orderBy: [{ date_time_end: 'asc' }, { date_time_start: 'asc' }],
        });
        return hikes.map(toHikeResponse);
    }
  
}

export default HikeDAO;
