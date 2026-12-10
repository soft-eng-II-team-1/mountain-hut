// MH-14 - Receive updates: the email sent after a reservation change ('modified')
import { jest } from '@jest/globals';

jest.unstable_mockModule('../../config/mailer.js', () => ({
    sendEmail: jest.fn(),
}));

const { buildConfirmationEmail, sendReservationConfirmation } = await import('../../services/reservationConfirmation.js');
const { sendEmail } = await import('../../config/mailer.js');

const details = {
    reservation_id: '123e4567-e89b-12d3-a456-426655440000',
    people: 5,
    requirements: [
        { allergies: false, description: 'Two children' },
        { allergies: true, description: 'Nut allergy' },
    ],
    slot: {
        date_time_start: new Date('2026-07-15T10:00:00Z'),
        date_time_end: new Date('2026-07-15T12:00:00Z'),
    },
    hiker: { name: 'Mario', surname: 'Rossi', email: 'mario.rossi@example.com' },
    tables: [{ number: 'T02', seats_reserved: 4 }, { number: 'T04', seats_reserved: 1 }],
};

describe('Confirmation email of a changed booking', () => {
    it('says that the booking was updated and shows the new details', () => {
        const { to, subject, text, html } = buildConfirmationEmail(details, 'modified');

        expect(to).toBe('mario.rossi@example.com');
        expect(subject).toBe('Mountain Hut - Booking updated');
        expect(html).toContain('Booking updated');
        for (const body of [text, html]) {
            expect(body).toContain('your reservation at Fond des Fours Mountain Hut has been updated.');
            expect(body).toContain('Please review the complete reservation details below and adjust your trip plans as needed.');
            expect(body).toContain('All times are shown in hut local time (Europe/Rome).');
            expect(body).toContain('123e4567-e89b-12d3-a456-426655440000');
            expect(body).toContain('Mario Rossi');
            expect(body).toContain('Wednesday, 15 July 2026');
            expect(body).toContain('12:00 - 14:00');
            expect(body).toContain('5 people');
            expect(body).toContain('T02 (4 seats), T04 (1 seat)');
            expect(body).toContain('Two children');
            expect(body).toContain('ALLERGY: Nut allergy');
            expect(body).toContain('Please keep the booking reference: you may need it to change or cancel the reservation.');
            expect(body).toContain('Reservations can be modified up to 48 hours before the booked time slot, subject to table availability.');
        }
        expect(text).toContain('To edit your reservation, log in to your account and go to the "My Bookings" page.');
        expect(html).toContain('To edit your reservation, log in to your account and go to the &quot;My Bookings&quot; page.');
    });

    it('handles a single person with no requirements or assigned tables', () => {
        const { text, html } = buildConfirmationEmail({ ...details, people: 1, requirements: [], tables: [] }, 'modified');

        expect(text).toContain('Requirements: None');
        for (const body of [text, html]) {
            expect(body).toContain('1 person');
            expect(body).toContain('None');
            expect(body).not.toContain('Tables');
        }
    });

    it('escapes the hiker name and requirements in the modification HTML', () => {
        const { text, html } = buildConfirmationEmail({
            ...details,
            hiker: { ...details.hiker, name: '<b>Mario</b>' },
            requirements: [{ allergies: true, description: '<script>alert("nuts")</script>' }],
        }, 'modified');

        expect(text).toContain('<b>Mario</b> Rossi');
        expect(text).toContain('ALLERGY: <script>alert("nuts")</script>');
        expect(html).toContain('&lt;b&gt;Mario&lt;/b&gt; Rossi');
        expect(html).toContain('ALLERGY: &lt;script&gt;alert(&quot;nuts&quot;)&lt;/script&gt;');
        expect(html).not.toContain('<b>Mario</b>');
        expect(html).not.toContain('<script>');
    });

    it('is sent with the "updated" subject', async () => {
        sendEmail.mockResolvedValue({ messageId: 'msg-1' });

        await sendReservationConfirmation(details, 'modified');

        expect(sendEmail).toHaveBeenCalledWith(
            'mario.rossi@example.com', 'Mountain Hut - Booking updated', expect.any(String), expect.any(String),
        );
    });
});
