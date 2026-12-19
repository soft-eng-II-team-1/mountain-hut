// MH-24: content of the emails sent to the warden (pure functions, nothing to mock).
import {
    buildHikeNotificationEmail, buildHikerReturnedEmail, buildOverdueHikeEmail, OVERDUE_STAGE_HOURS,
} from '../../services/overdueHikeEmail.js';

const MINUTE = 60 * 1000;
// 15 July 2026, 18:00 in hut time (UTC+2)
const EXPECTED_RETURN = new Date('2026-07-15T16:00:00.000Z');

const hikeDetails = (overrides = {}) => ({
    hike_id: 'hike-1',
    destination: 'Rifugio Quintino Sella',
    route: 'via the Chiaretto lake',
    waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
    date_time_start: new Date('2026-07-15T06:00:00.000Z'),
    date_time_end: EXPECTED_RETURN,
    party_size: 2,
    hiker: {
        name: 'Mario', surname: 'Rossi', email: 'mario.rossi@test.it',
        phone: '+39 3331234567', emergency_contact: '+39 3339876543',
    },
    people: [{ name: 'Giulia', surname: 'Bianchi', phone: '+39 3330000000' }],
    ...overrides,
});

describe('OVERDUE_STAGE_HOURS', () => {
    it('defines one alert per hour, from 2 to 6 hours after the expected return time', () => {
        expect(OVERDUE_STAGE_HOURS).toEqual({
            overdue_2_hours: 2, overdue_3_hours: 3, overdue_4_hours: 4, overdue_5_hours: 5, overdue_6_hours: 6,
        });
    });
});

describe('buildOverdueHikeEmail', () => {
    it.each([
        ['overdue_2_hours', 2, 1, '21:00'],
        ['overdue_3_hours', 3, 2, '22:00'],
        ['overdue_4_hours', 4, 3, '23:00'],
        ['overdue_5_hours', 5, 4, '00:00'],
    ])('%s: states the delay, the alert number and the time of the next alert', (stage, hours, number, next) => {
        const { subject, text, html } = buildOverdueHikeEmail(hikeDetails(), stage);

        expect(subject).toBe(`Mountain Hut - ALERT: Mario Rossi overdue by ${hours} hours`);
        for (const content of [text, html]) {
            expect(content).toContain(`ALERT ${number} OF 5`);
            expect(content).toContain(`${hours} hours overdue and is considered missing`);
            expect(content).toContain(`a new alert will be sent at ${next}`);
        }
    });

    it('overdue_6_hours: is the final alert and announces no further ones', () => {
        const { subject, text } = buildOverdueHikeEmail(hikeDetails(), 'overdue_6_hours');

        expect(subject).toBe('Mountain Hut - FINAL ALERT: Mario Rossi overdue by 6 hours');
        expect(text).toContain('FINAL ALERT 5 OF 5');
        expect(text).toContain('no further alerts will be sent');
        expect(text).not.toContain('a new alert will be sent at');
    });

    it('contains the hike, the hiker contacts and the party, with times in hut time', () => {
        const { text } = buildOverdueHikeEmail(hikeDetails(), 'overdue_2_hours');

        expect(text).toContain('The expected return time was 18:00');
        expect(text).toContain('Destination: Rifugio Quintino Sella');
        expect(text).toContain('Route: via the Chiaretto lake');
        expect(text).toContain('Waypoints: Viso Mozzo → Lago Fiorenza');
        expect(text).toContain('Phone: +39 3331234567');
        expect(text).toContain('Email: mario.rossi@test.it');
        expect(text).toContain('Emergency contact: +39 3339876543');
        expect(text).toContain('Party size: 2 people');
        expect(text).toContain('Companions: Giulia Bianchi (+39 3330000000)');
    });

    it('handles missing contacts, waypoints and companions', () => {
        const hike = hikeDetails({ waypoints: [], people: undefined, party_size: undefined });
        hike.hiker = { ...hike.hiker, phone: null, emergency_contact: '  ' };

        const { text } = buildOverdueHikeEmail(hike, 'overdue_2_hours');

        expect(text).toContain('Phone: Not provided');
        expect(text).toContain('Emergency contact: Not provided');
        expect(text).toContain('Party size: 1 person');
        expect(text).not.toContain('Waypoints');
        expect(text).not.toContain('Companions');
    });

    it('escapes the text written by the hiker in the html version', () => {
        const { html } = buildOverdueHikeEmail(
            hikeDetails({ destination: '<script>alert("x")</script>' }), 'overdue_2_hours');

        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    });

    it('rejects an unknown stage', () => {
        expect(() => buildOverdueHikeEmail(hikeDetails(), 'overdue_7_hours'))
            .toThrow('Unknown overdue stage: overdue_7_hours');
    });
});

describe('buildHikerReturnedEmail', () => {
    it('tells the warden that the hiker is safe and the emergency is resolved', () => {
        const returnedAt = new Date(EXPECTED_RETURN.getTime() + 155 * MINUTE);

        const { subject, text, html } = buildHikerReturnedEmail(hikeDetails(), returnedAt);

        expect(subject).toBe('Mountain Hut - Hiker returned: Mario Rossi is safe');
        for (const content of [text, html]) {
            expect(content).toContain('EMERGENCY RESOLVED');
            expect(content).toContain('no further alerts will be sent for this hike');
        }
        expect(text).toMatch(/Safe arrival: .*20:35/);
        expect(text).toContain('Delay: 2 h 35 min');
    });

    it.each([[180, '3 h'], [45, '45 min'], [-10, '0 min']])('formats a delay of %i minutes as "%s"', (minutes, expected) => {
        const { text } = buildHikerReturnedEmail(
            hikeDetails(), new Date(EXPECTED_RETURN.getTime() + minutes * MINUTE));

        expect(text.split('\n')).toContain(`Delay: ${expected}`);
    });
});

describe('buildHikeNotificationEmail', () => {
    it('builds the email matching the stage of the notification', () => {
        const hike = hikeDetails();

        expect(buildHikeNotificationEmail(hike, 'overdue_3_hours')).toEqual(buildOverdueHikeEmail(hike, 'overdue_3_hours'));
        expect(buildHikeNotificationEmail(hike, 'returned', EXPECTED_RETURN))
            .toEqual(buildHikerReturnedEmail(hike, EXPECTED_RETURN));
    });
});
