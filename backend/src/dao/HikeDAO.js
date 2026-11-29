import { prisma } from '../../prisma.client.ts';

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
});

//error with a code that the routes translates into an HTTP status
export class HikeError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

class HikeDAO {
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

    //MH-22: current hike of the hiker, i.e. his first hike not completed yet (already started or planned
    //for later, so that it can also be cancelled before it starts). null if there is none
    async getCurrentHike(hikerId) {
        const hike = await prisma.hike.findFirst({
            where: { hiker_id: hikerId, completed: false },
            orderBy: [{ date_time_start: 'asc' }, { date_time_end: 'asc' }],
        });
        return hike ? toOwnHikeResponse(hike) : null;
    }

    //MH-22: the hiker confirms the safe arrival (completed = true), so no follow-up action is needed.
    //If the hike has not started yet, completing it means it has been cancelled
    async completeHike(hikeId, hikerId) {
        //conditional update: only an own hike not completed yet, so two concurrent confirmations cannot both succeed
        const { count } = await prisma.hike.updateMany({
            where: { hike_id: hikeId, hiker_id: hikerId, completed: false },
            data: { completed: true },
        });

        if (count === 0) {
            const hike = await prisma.hike.findUnique({ where: { hike_id: hikeId } });
            //a hike of another hiker is reported as not found, so the client cannot find out the hikes of others
            if (!hike || hike.hiker_id !== hikerId) {
                throw new HikeError('NOT_FOUND', 'Hike not found');
            }
            throw new HikeError('ALREADY_COMPLETED', 'Hike already completed');
        }

        const hike = toOwnHikeResponse(await prisma.hike.findUnique({ where: { hike_id: hikeId } }));
        return { ...hike, cancelled: !hike.started };
    }
}

export default HikeDAO;
