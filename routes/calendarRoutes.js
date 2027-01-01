/* Terminarz do kalendarza telefonu: /kalendarz.ics?przed=120 (subskrypcja) i &plik=1 (pobranie pliku). */
const express = require('express');
const { Match } = require('../models/Database');
const { resolveSeason } = require('../services/seasons');
const { buildCalendar, parseAlarms } = require('../services/calendar');
const { rateLimit } = require('../middleware/auth');

const router = express.Router();

router.get('/kalendarz.ics', rateLimit({ key: 'ics', max: 60 }), async (req, res) => {
    try {
        const season = await resolveSeason(req);
        const matches = await Match.find({ season: season.year }).lean();
        const host = /^[\w.-]+(:\d+)?$/.test(req.get('host') || '') ? req.get('host') : 'localhost';
        const text = buildCalendar(season, matches, { alarms: parseAlarms(req.query.przed), site: `${req.protocol}://${host}/` });
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Content-Disposition', `${req.query.plik ? 'attachment' : 'inline'}; filename="zuzlowy-typer-${season.year}.ics"`);
        res.send(text);
    } catch (e) {
        console.error('❌ kalendarz:', e);
        res.status(500).send('Nie udało się przygotować kalendarza.');
    }
});

module.exports = router;
