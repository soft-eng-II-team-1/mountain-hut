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
}

export default HikeDAO;