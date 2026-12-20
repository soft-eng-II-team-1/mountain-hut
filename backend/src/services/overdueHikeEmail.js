/**
 * Warden emails for MH-24 ("Identify overdue hikers").
 *
 * If a hiker does not record the end of the hike, 2 hours after the expected
 * return time the hike is considered overdue: the warden receives an alert,
 * and a new one after each following hour, until 6 hours are reached.
 * If the hiker then marks a safe arrival, the warden receives a "hiker returned" email.
 *
 * Every email matches a stage of `hike_notification` (enum `hike_notification_stage`):
 *   overdue_2_hours ... overdue_6_hours  -> overdue alert (1 of 5 ... 5 of 5)
 *   returned                             -> hiker returned
 *
 * The hours of delay come from the stage, not from the current time, so an email
 * sent again after a failed attempt shows the same content.
 *
 * This module only builds the content of the emails (pure, no DB access, no sending):
 * choosing the recipients and sending the email is done by the notification system.
 */

import { HUT_TIME_ZONE } from './hutTime.js';

const HUT_NAME = 'Fond des Fours Mountain Hut';

const HOUR_MS = 60 * 60 * 1000;

// Hours after the expected return time of each overdue stage
export const OVERDUE_STAGE_HOURS = Object.freeze({
    overdue_2_hours: 2,
    overdue_3_hours: 3,
    overdue_4_hours: 4,
    overdue_5_hours: 5,
    overdue_6_hours: 6,
});

export const RETURNED_STAGE = 'returned';

const FIRST_ALERT_HOURS = OVERDUE_STAGE_HOURS.overdue_2_hours;
const LAST_ALERT_HOURS = OVERDUE_STAGE_HOURS.overdue_6_hours;
const TOTAL_ALERTS = LAST_ALERT_HOURS - FIRST_ALERT_HOURS + 1;

const COLORS = {
    text: '#23404d',
    muted: '#536b75',
    border: '#d5dbe0',
    background: '#f3f5f7',
    alert: '#cc6000',
    alertBackground: '#fff4e5',
    finalAlert: '#b3261e',
    finalAlertBackground: '#fdecea',
    resolved: '#2e7d32',
    resolvedBackground: '#edf7ee',
};

// Escapes text written by users before putting it in the html
const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// "Wednesday, 15 July 2026, 18:00" in hut time
const formatDateTime = (date) => new Date(date).toLocaleString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: HUT_TIME_ZONE,
});

// "18:00" in hut time
const formatTime = (date) => new Date(date).toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: HUT_TIME_ZONE,
});

const plural = (count, singular, pluralForm) => `${count} ${count === 1 ? singular : pluralForm}`;

// "2 h 35 min", "45 min", "3 h"
const formatDuration = (ms) => {
    const totalMinutes = Math.max(0, Math.round(ms / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes} min`;
    return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
};

const fullName = (person) => `${person.name} ${person.surname}`;

const orNotProvided = (value) => (value?.trim() ? value : 'Not provided');

// Rows of the hike, shared by both emails
const hikeRows = (hike) => [
    ['Hike reference', hike.hike_id],
    ['Destination', hike.destination],
    ['Route', hike.route],
    ...(hike.waypoints?.length ? [['Waypoints', hike.waypoints.join(' → ')]] : []),
    ['Departure', formatDateTime(hike.date_time_start)],
    ['Expected return', formatDateTime(hike.date_time_end)],
];

// Contacts of the hiker who registered the hike
const hikerRows = (hiker) => [
    ['Name', fullName(hiker)],
    ['Phone', orNotProvided(hiker.phone)],
    ['Email', hiker.email],
    ['Emergency contact', orNotProvided(hiker.emergency_contact)],
];

// Party size and the other members of the party (hike_people), if any
const partyRows = (hike) => {
    const people = hike.people ?? [];
    const size = hike.party_size ?? people.length + 1;
    const rows = [['Party size', plural(size, 'person', 'people')]];
    people.forEach((member, index) => {
        const phone = member.phone?.trim() ? ` (${member.phone})` : '';
        rows.push([index === 0 ? 'Companions' : '', `${fullName(member)}${phone}`]);
    });
    return rows;
};

/*** Rendering ***/

const textSection = (title, rows) => [
    title.toUpperCase(),
    ...rows.map(([label, value]) => (label ? `${label}: ${value}` : `  ${value}`)),
].join('\n');

const htmlSection = (title, rows) => `
          <h2 style="margin:20px 0 8px;font-size:15px;color:${COLORS.text};">${escapeHtml(title)}</h2>
          <table role="presentation" cellpadding="0" cellspacing="0"
                 style="width:100%;font-size:14px;border:1px solid ${COLORS.border};border-radius:8px;">${rows.map(([label, value]) => `
            <tr>
              <td style="padding:8px 12px;color:${COLORS.muted};white-space:nowrap;vertical-align:top;width:35%;">${escapeHtml(label)}</td>
              <td style="padding:8px 12px;color:${COLORS.text};font-weight:600;">${escapeHtml(value)}</td>
            </tr>`).join('')}
          </table>`;

/**
 * Builds the text and html version of a warden email.
 *
 * @param {{ title: string, color: string, background: string, badge: string,
 *           summary: string[], sections: [string, [string, string][]][], closing: string[] }} content
 */
const renderEmail = ({ title, color, background, badge, summary, sections, closing }) => {
    const text = [
        `${badge} - ${title}`,
        '',
        'Dear Warden,',
        '',
        ...summary,
        '',
        ...sections.flatMap(([sectionTitle, rows]) => [textSection(sectionTitle, rows), '']),
        ...closing,
        '',
        `${HUT_NAME} - automatic notification`,
    ].join('\n');

    const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta name="format-detection" content="telephone=no">
  </head>
  <body style="margin:0;padding:24px;background:${COLORS.background};font-family:Arial,Helvetica,sans-serif;color:${COLORS.text};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
           style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="background:${COLORS.muted};padding:20px 24px;color:#ffffff;">
          <div style="font-size:18px;font-weight:bold;letter-spacing:0.5px;">FOND DES FOURS</div>
          <div style="font-size:11px;letter-spacing:0.5px;">MOUNTAIN HUT</div>
        </td>
      </tr>
      <tr>
        <td style="background:${background};border-left:6px solid ${color};padding:12px 24px;">
          <span style="font-size:12px;font-weight:bold;letter-spacing:1px;color:${color};">${escapeHtml(badge)}</span>
        </td>
      </tr>
      <tr>
        <td style="padding:24px;">
          <h1 style="margin:0 0 12px;font-size:20px;color:${color};">${escapeHtml(title)}</h1>
          <p style="margin:0 0 8px;font-size:14px;">Dear Warden,</p>
          ${summary.map((line) => `<p style="margin:0 0 8px;font-size:14px;">${escapeHtml(line)}</p>`).join('\n          ')}
          ${sections.map(([sectionTitle, rows]) => htmlSection(sectionTitle, rows)).join('')}
          ${closing.map((line) => `<p style="margin:16px 0 0;font-size:13px;color:${COLORS.muted};">${escapeHtml(line)}</p>`).join('\n          ')}
          <p style="margin:16px 0 0;font-size:12px;color:${COLORS.muted};">${escapeHtml(HUT_NAME)} - automatic notification</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

    return { text, html };
};

/*** Emails ***/

/**
 * @typedef {object} HikeEmailDetails
 * @property {string} hike_id
 * @property {string} destination
 * @property {string} route
 * @property {string[]} [waypoints]
 * @property {Date | string} date_time_start
 * @property {Date | string} date_time_end  expected return time
 * @property {number} [party_size]          hiker included (default: companions + 1)
 * @property {{ name: string, surname: string, email: string,
 *              phone?: string | null, emergency_contact?: string | null }} hiker
 * @property {{ name: string, surname: string, phone?: string | null }[]} [people]  other party members
 */

/**
 * Builds the overdue alert sent to the warden, one for each stage
 * from 2 to 6 hours after the expected return time.
 *
 * @param {HikeEmailDetails} hike
 * @param {keyof typeof OVERDUE_STAGE_HOURS} stage
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildOverdueHikeEmail(hike, stage) {
    if (!Object.hasOwn(OVERDUE_STAGE_HOURS, stage)) {
        throw new Error(`Unknown overdue stage: ${stage}`);
    }
    const hours = OVERDUE_STAGE_HOURS[stage];

    const name = fullName(hike.hiker);
    const expectedReturn = new Date(hike.date_time_end);
    const alertNumber = hours - FIRST_ALERT_HOURS + 1;
    const isLast = hours === LAST_ALERT_HOURS;
    const overdue = plural(hours, 'hour', 'hours');

    const summary = [
        `${name} has not recorded the end of the hike to ${hike.destination}.`,
        `The expected return time was ${formatTime(expectedReturn)}: the hiker is now ${overdue} overdue and is considered missing.`,
        'Please assess the situation and initiate the appropriate safety procedure.',
    ];

    const nextAlert = new Date(expectedReturn.getTime() + (hours + 1) * HOUR_MS);
    const closing = [
        isLast
            ? 'This is the last automatic alert for this hike: no further alerts will be sent.'
            : `If the hiker does not check in, a new alert will be sent at ${formatTime(nextAlert)}.`,
        'If the hiker marks a safe arrival, the alerts stop and you will receive a confirmation email.',
    ];

    const { text, html } = renderEmail({
        title: `Hiker overdue by ${overdue}`,
        color: isLast ? COLORS.finalAlert : COLORS.alert,
        background: isLast ? COLORS.finalAlertBackground : COLORS.alertBackground,
        badge: `${isLast ? 'FINAL ALERT' : 'ALERT'} ${alertNumber} OF ${TOTAL_ALERTS}`,
        summary,
        sections: [
            ['Hiker', hikerRows(hike.hiker)],
            ['Hike', [...hikeRows(hike), ['Overdue by', overdue]]],
            ['Party', partyRows(hike)],
        ],
        closing,
    });

    return {
        subject: `Mountain Hut - ${isLast ? 'FINAL ALERT' : 'ALERT'}: ${name} overdue by ${overdue}`,
        text,
        html,
    };
}

/**
 * Builds the email sent to the warden when an overdue hiker marks a safe arrival.
 *
 * @param {HikeEmailDetails} hike
 * @param {Date | string} [returnedAt] when the hiker marked the safe arrival
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildHikerReturnedEmail(hike, returnedAt = new Date()) {
    const name = fullName(hike.hiker);
    const returned = new Date(returnedAt);
    const delay = returned.getTime() - new Date(hike.date_time_end).getTime();

    const { text, html } = renderEmail({
        title: 'Hiker returned safely',
        color: COLORS.resolved,
        background: COLORS.resolvedBackground,
        badge: 'EMERGENCY RESOLVED',
        summary: [
            `${name} has marked a safe arrival from the hike to ${hike.destination}.`,
            'The emergency is resolved: no further alerts will be sent for this hike.',
        ],
        sections: [
            ['Hike', [
                ...hikeRows(hike),
                ['Safe arrival', formatDateTime(returned)],
                ['Delay', formatDuration(delay)],
            ]],
            ['Hiker', hikerRows(hike.hiker)],
            ['Party', partyRows(hike)],
        ],
        closing: ['If a safety procedure was started, please make sure it is called off.'],
    });

    return {
        subject: `Mountain Hut - Hiker returned: ${name} is safe`,
        text,
        html,
    };
}

/**
 * Builds the warden email of a `hike_notification` from its stage.
 *
 * @param {HikeEmailDetails} hike
 * @param {keyof typeof OVERDUE_STAGE_HOURS | 'returned'} stage
 * @param {Date | string} [returnedAt] only for the 'returned' stage
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildHikeNotificationEmail(hike, stage, returnedAt) {
    return stage === RETURNED_STAGE
        ? buildHikerReturnedEmail(hike, returnedAt)
        : buildOverdueHikeEmail(hike, stage);
}
