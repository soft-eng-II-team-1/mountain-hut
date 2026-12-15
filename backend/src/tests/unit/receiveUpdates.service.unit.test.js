// MH-14 - Receive updates: the email sent to the hiker after a change made by the hut staff (MH-13)
import { jest } from '@jest/globals';

jest.unstable_mockModule('../../config/mailer.js', () => ({
    sendEmail: jest.fn(),
}));

const { buildReservationUpdateEmail, sendReservationUpdate } = await import('../../services/reservationUpdate.js');
const { sendEmail } = await import('../../config/mailer.js');

const SUBJECT = 'Mountain Hut - Your reservation was modified by hut staff';

const before = {
    reservation_id: '123e4567-e89b-12d3-a456-426655440000',
    people: 2,
    requirements: [],
    slot: {
        date_time_start: new Date('2027-01-20T11:00:00Z'), // winter: Europe/Rome is UTC+1
        date_time_end: new Date('2027-01-20T13:00:00Z'),
    },
    hiker: { name: 'Mario', surname: 'Rossi', email: 'mario.rossi@example.com' },
    tables: [{ number: 'T01', seats_reserved: 2 }],
};

// tables and requirements out of order: the email sorts them
const after = {
    ...before,
    people: 5,
    requirements: [
        { allergies: false, description: 'Two children' },
        { allergies: true, description: 'Nut allergy' },
        { allergies: false, description: 'Celiac' },
    ],
    tables: [{ number: 'T03', seats_reserved: 1 }, { number: 'T02', seats_reserved: 4 }],
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('Email of a reservation modified by the hut staff', () => {
    it('says that the staff modified the reservation, lists what changed and the updated reservation', () => {
        const { to, subject, text, html } = buildReservationUpdateEmail(before, after);

        expect(to).toBe('mario.rossi@example.com');
        expect(subject).toBe(SUBJECT);
        expect(text).toContain('Dear Mario Rossi,');
        expect(text).toContain('hut staff have modified your reservation at Fond des Fours Mountain Hut.');
        expect(text).toContain('All times are shown in hut local time (Europe/Rome).');

        expect(text).toContain([
            'What changed:',
            'Party size: 2 people → 5 people',
            'Tables: T01 (2 seats) → T02 (4 seats), T03 (1 seat)',
            'Requirements: None → ALLERGY: Nut allergy; Celiac; Two children',
            '',
            'Updated reservation details:',
            'Booking reference: 123e4567-e89b-12d3-a456-426655440000',
            'Name: Mario Rossi',
            'Date: Wednesday, 20 January 2027',
            'Time: 12:00 - 14:00',
            'Party size: 5 people',
            'Tables: T02 (4 seats), T03 (1 seat)',
            'Requirements: ALLERGY: Nut allergy; Celiac; Two children',
            '',
            'See you in the mountains!',
            'Fond des Fours Mountain Hut',
        ].join('\n'));

        expect(html).toContain('Reservation modified by hut staff');
        expect(html).toContain('What changed');
        expect(html).toContain('2 people &rarr; 5 people');
        expect(html).toContain('Updated reservation details');
        for (const value of ['Wednesday, 20 January 2027', '12:00 - 14:00', 'T02 (4 seats), T03 (1 seat)']) {
            expect(html).toContain(value);
        }
    });

    it('lists only what changed', () => {
        const { text } = buildReservationUpdateEmail(after, { ...after, requirements: [] });

        expect(text).toContain('What changed:\nRequirements: ALLERGY: Nut allergy; Celiac; Two children → None\n\n');
        expect(text).not.toContain('Party size: 5 people →');
        expect(text).not.toContain('Tables: T02 (4 seats), T03 (1 seat) →');
    });

    it('without the reservation before the change, sends only the updated details', () => {
        const { text, html } = buildReservationUpdateEmail(null, after);

        expect(text).not.toContain('What changed');
        expect(html).not.toContain('What changed');
        expect(text).toContain('Updated reservation details:\nBooking reference: 123e4567-e89b-12d3-a456-426655440000');
    });

    it('works with a single person and with details without requirements and tables', () => {
        const { requirements, tables, ...withoutLists } = before;

        const { text } = buildReservationUpdateEmail(withoutLists, { ...withoutLists, people: 1 });

        expect(text).toContain('What changed:\nParty size: 2 people → 1 person\n\n');
        expect(text).toContain('Party size: 1 person\nRequirements: None');
        expect(text).not.toContain('Tables');
    });

    it('escapes the name and the requirements in the html', () => {
        const changed = {
            ...after,
            hiker: { ...after.hiker, name: '<b>Mario</b>' },
            requirements: [{ allergies: true, description: `<script>alert("nuts' & co")</script>` }],
        };

        const { text, html } = buildReservationUpdateEmail(before, changed);

        expect(text).toContain('Dear <b>Mario</b> Rossi,');
        expect(html).toContain('&lt;b&gt;Mario&lt;/b&gt; Rossi');
        expect(html).toContain('ALLERGY: &lt;script&gt;alert(&quot;nuts&#39; &amp; co&quot;)&lt;/script&gt;');
        expect(html).not.toContain('<script>');
    });
});

describe('sendReservationUpdate', () => {
    it('sends the email to the hiker and returns true', async () => {
        sendEmail.mockResolvedValue({ messageId: 'msg-1' });

        await expect(sendReservationUpdate(before, after)).resolves.toBe(true);

        expect(sendEmail).toHaveBeenCalledWith(
            'mario.rossi@example.com', SUBJECT,
            expect.stringContaining('Party size: 2 people → 5 people'), expect.stringContaining('<!DOCTYPE html>'),
        );
    });

    it('sends nothing for a temporary contact, who has no email address', async () => {
        await expect(sendReservationUpdate(before, { ...after, hiker: null })).resolves.toBe(false);
        await expect(sendReservationUpdate(before, null)).resolves.toBe(false);

        expect(sendEmail).not.toHaveBeenCalled();
    });

    it('does not throw if the email cannot be sent: logs the error and returns false', async () => {
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        sendEmail.mockRejectedValue(new Error('SMTP down'));

        await expect(sendReservationUpdate(before, after)).resolves.toBe(false);

        expect(consoleErrorSpy).toHaveBeenCalledWith(
            `Reservation update email for reservation ${after.reservation_id} not sent:`, expect.any(Error),
        );
        consoleErrorSpy.mockRestore();
    });
});
