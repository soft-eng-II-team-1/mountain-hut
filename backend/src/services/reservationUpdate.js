/**
 * Reservation update notification for MH-14 ("Receive updates").
 *
 * Kept completely separate from MH-03/MH-06 (reservationConfirmation.js).
 * Notifies a hiker when hut staff modify their reservation, showing what
 * changed (old value -> new value) together with the full updated details.
 */

import { sendEmail } from '../config/mailer.js';
import { HUT_TIME_ZONE } from './hutTime.js';

const HUT_NAME = 'Fond des Fours Mountain Hut';
const SUBJECT = 'Mountain Hut - Your reservation was modified by hut staff';

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatDate = (date) => new Date(date).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: HUT_TIME_ZONE,
});

const formatTime = (date) => new Date(date).toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: HUT_TIME_ZONE,
});

const formatParty = (people) => `${people} ${people === 1 ? 'person' : 'people'}`;

const formatTables = (tables = []) => [...tables]
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
    .map((t) => `${t.number} (${t.seats_reserved} ${t.seats_reserved === 1 ? 'seat' : 'seats'})`)
    .join(', ');

const formatRequirements = (requirements = []) => [...requirements]
    .sort((a, b) => (Number(b.allergies) - Number(a.allergies)) || a.description.localeCompare(b.description))
    .map((r) => `${r.allergies ? 'ALLERGY: ' : ''}${r.description}`)
    .join('; ') || 'None';

const collectChanges = (previousDetails, updatedDetails) => {
    if (!previousDetails) return [];

    const changes = [];
    if (previousDetails.people !== updatedDetails.people) {
        changes.push(['Party size', formatParty(previousDetails.people), formatParty(updatedDetails.people)]);
    }

    const previousTables = formatTables(previousDetails.tables) || 'None';
    const updatedTables = formatTables(updatedDetails.tables) || 'None';
    if (previousTables !== updatedTables) {
        changes.push(['Tables', previousTables, updatedTables]);
    }

    const previousRequirements = formatRequirements(previousDetails.requirements);
    const updatedRequirements = formatRequirements(updatedDetails.requirements);
    if (previousRequirements !== updatedRequirements) {
        changes.push(['Requirements', previousRequirements, updatedRequirements]);
    }

    return changes;
};

/**
 * Builds the plain-text and HTML email notifying a hiker that hut staff
 * modified their reservation.
 *
 * @param {object | null} previousDetails output of ReservationDAO.getReservationDetails before the edit
 * @param {object} updatedDetails output of ReservationDAO.getReservationDetails after the edit
 * @returns {{ to: string, subject: string, text: string, html: string }}
 */
export function buildReservationUpdateEmail(previousDetails, updatedDetails) {
    const { reservation_id, people, requirements = [], slot, hiker, tables = [] } = updatedDetails;
    const fullName = `${hiker.name} ${hiker.surname}`;
    const date = formatDate(slot.date_time_start);
    const time = `${formatTime(slot.date_time_start)} - ${formatTime(slot.date_time_end)}`;
    const party = formatParty(people);
    const formattedTables = formatTables(tables);
    const notes = formatRequirements(requirements);
    const changes = collectChanges(previousDetails, updatedDetails);

    const intro = `hut staff have modified your reservation at ${HUT_NAME}. Please review what changed and your updated reservation details below so you can re-plan your trip if needed. All times are shown in hut local time (${HUT_TIME_ZONE}).`;

    const detailRows = [
        ['Booking reference', reservation_id],
        ['Name', fullName],
        ['Date', date],
        ['Time', time],
        ['Party size', party],
        ...(formattedTables ? [['Tables', formattedTables]] : []),
        ['Requirements', notes],
    ];

    const textLines = [
        `Dear ${fullName},`,
        '',
        intro,
        '',
    ];
    if (changes.length) {
        textLines.push(
            'What changed:',
            ...changes.map(([label, oldValue, newValue]) => `${label}: ${oldValue} → ${newValue}`),
            '',
        );
    }
    textLines.push(
        'Updated reservation details:',
        ...detailRows.map(([label, value]) => `${label}: ${value}`),
        '',
        'See you in the mountains!',
        HUT_NAME,
    );
    const text = textLines.join('\n');

    const htmlChangesSection = changes.length ? `
          <h2 style="margin:0 0 8px;font-size:15px;color:#23404d;">What changed</h2>
          <table role="presentation" cellpadding="0" cellspacing="0"
                 style="width:100%;margin:0 0 16px;font-size:14px;border:1px solid #d5dbe0;border-radius:8px;background:#f8fafb;">${changes.map(([label, oldValue, newValue]) => `
            <tr>
              <td style="padding:8px 12px;color:#536b75;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td>
              <td style="padding:8px 12px;color:#23404d;font-weight:600;">${escapeHtml(oldValue)} &rarr; ${escapeHtml(newValue)}</td>
            </tr>`).join('')}
          </table>` : '';

    const htmlDetailRows = detailRows.map(([label, value]) => `
            <tr>
              <td style="padding:8px 12px;color:#536b75;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td>
              <td style="padding:8px 12px;color:#23404d;font-weight:600;">${escapeHtml(value)}</td>
            </tr>`).join('');

    const html = `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f3f5f7;font-family:Arial,Helvetica,sans-serif;color:#23404d;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
           style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="background:#536b75;padding:20px 24px;color:#ffffff;">
          <div style="font-size:18px;font-weight:bold;letter-spacing:0.5px;">FOND DES FOURS</div>
          <div style="font-size:11px;letter-spacing:0.5px;">MOUNTAIN HUT</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;">
          <h1 style="margin:0 0 8px;font-size:20px;color:#cc6000;">Reservation modified by hut staff</h1>
          <p style="margin:0 0 16px;font-size:14px;">Dear ${escapeHtml(fullName)},<br>
            ${escapeHtml(intro)}</p>${htmlChangesSection}
          <h2 style="margin:0 0 8px;font-size:15px;color:#23404d;">Updated reservation details</h2>
          <table role="presentation" cellpadding="0" cellspacing="0"
                 style="width:100%;font-size:14px;border:1px solid #d5dbe0;border-radius:8px;">${htmlDetailRows}
          </table>
          <p style="margin:16px 0 0;font-size:14px;">See you in the mountains!<br>${escapeHtml(HUT_NAME)}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

    return { to: hiker.email, subject: SUBJECT, text, html };
}

/**
 * Sends the MH-14 update notification to the hiker if they have an email address.
 * Never throws: delivery failures are logged and return false so saved changes
 * are not affected.
 *
 * @param {object | null} previousDetails output of ReservationDAO.getReservationDetails before the edit
 * @param {object | null} updatedDetails output of ReservationDAO.getReservationDetails after the edit
 * @returns {Promise<boolean>}
 */
export async function sendReservationUpdate(previousDetails, updatedDetails) {
    if (!updatedDetails?.hiker?.email) {
        return false;
    }
    try {
        const { to, subject, text, html } = buildReservationUpdateEmail(previousDetails, updatedDetails);
        await sendEmail(to, subject, text, html);
        return true;
    } catch (error) {
        console.error(`Reservation update email for reservation ${updatedDetails.reservation_id} not sent:`, error);
        return false;
    }
}
