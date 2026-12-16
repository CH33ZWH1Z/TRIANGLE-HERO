/* Petit lecteur de fichiers MIDI (format 0 et 1).
   parseMidi(arrayBuffer) → { duration, notes: [{ time, dur, ch, note, vel, program }], programs, names }
   Les temps sont en secondes, changements de tempo compris. */
(function (root) {
    'use strict';

    function parseMidi(buffer) {
        const data = new Uint8Array(buffer);
        let p = 0;
        const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(data[p++]); return s; };
        const u32 = () => { const v = (data[p] << 24 | data[p + 1] << 16 | data[p + 2] << 8 | data[p + 3]) >>> 0; p += 4; return v; };
        const u16 = () => { const v = data[p] << 8 | data[p + 1]; p += 2; return v; };
        const vlq = () => { let v = 0, b; do { b = data[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };

        if (str(4) !== 'MThd') throw new Error('Pas un fichier MIDI');
        const hlen = u32();
        const hstart = p;
        u16(); // format
        const ntracks = u16();
        const division = u16();
        p = hstart + hlen;
        if (division & 0x8000) throw new Error('MIDI en temps SMPTE non pris en charge');
        const ppq = division;

        const events = []; // { tick, type, ... }
        const names = [];
        for (let t = 0; t < ntracks && p < data.length; t++) {
            const id = str(4);
            const len = u32();
            const end = p + len;
            if (id !== 'MTrk') { p = end; continue; }
            let tick = 0, status = 0, name = '';
            while (p < end) {
                tick += vlq();
                let b = data[p];
                if (b & 0x80) { status = b; p++; } // sinon : running status
                const type = status & 0xf0, ch = status & 0x0f;
                if (status === 0xff) {
                    const mt = data[p++];
                    const ml = vlq();
                    if (mt === 0x51) events.push({ tick, type: 'tempo', uspq: data[p] << 16 | data[p + 1] << 8 | data[p + 2] });
                    if (mt === 0x03) { name = ''; for (let i = 0; i < ml; i++) name += String.fromCharCode(data[p + i]); }
                    p += ml;
                    if (mt === 0x2f) break;
                } else if (status === 0xf0 || status === 0xf7) {
                    const sl = vlq(); // ne pas écrire p += vlq() : p serait lu avant l'avance de vlq
                    p += sl;
                } else if (type === 0x90 || type === 0x80) {
                    const note = data[p++], vel = data[p++];
                    events.push({ tick, type: type === 0x90 && vel > 0 ? 'on' : 'off', ch, note, vel, track: t });
                } else if (type === 0xc0) {
                    events.push({ tick, type: 'program', ch, program: data[p++] });
                } else if (type === 0xd0) {
                    p += 1;
                } else {
                    p += 2; // 0xa0, 0xb0, 0xe0
                }
            }
            names[t] = name;
            p = end;
        }

        // Tri stable par tick (les fin de notes avant les débuts au même tick)
        const order = { tempo: 0, program: 1, off: 2, on: 3 };
        events.forEach((e, i) => { e.i = i; });
        events.sort((a, b) => a.tick - b.tick || order[a.type] - order[b.type] || a.i - b.i);

        // Ticks → secondes
        let uspq = 500000, lastTick = 0, sec = 0;
        const programs = new Array(16).fill(0);
        const tempos = [{ tick: 0, sec: 0, uspq }]; // pour convertir un tick en secondes après coup
        const open = new Map();
        const notes = [];
        for (const e of events) {
            sec += ((e.tick - lastTick) * uspq) / (ppq * 1e6);
            lastTick = e.tick;
            if (e.type === 'tempo') {
                uspq = e.uspq;
                tempos.push({ tick: e.tick, sec, uspq });
            }
            else if (e.type === 'program') programs[e.ch] = e.program;
            else if (e.type === 'on') {
                const n = { time: sec, tick: e.tick, dur: 0, ch: e.ch, note: e.note, vel: e.vel, program: programs[e.ch], track: e.track };
                const key = e.ch * 128 + e.note;
                if (!open.has(key)) open.set(key, []);
                open.get(key).push(n);
                notes.push(n);
            } else if (e.type === 'off') {
                const q = open.get(e.ch * 128 + e.note);
                const n = q && q.shift();
                if (n) n.dur = sec - n.time;
            }
        }
        for (const n of notes) if (!n.dur) n.dur = 0.1;
        const duration = notes.reduce((m, n) => Math.max(m, n.time + n.dur), 0);
        function tickToSec(tick) {
            let t = tempos[0];
            for (const x of tempos) if (x.tick <= tick) t = x;
            return t.sec + ((tick - t.tick) * t.uspq) / (ppq * 1e6);
        }
        return { duration, notes, programs, names, ppq, tickToSec };
    }

    // Triangle General MIDI : canal 10 (index 9), notes 80 (étouffé) et 81 (ouvert)
    const TRIANGLE_NOTES = [80, 81];
    function isTriangle(n) { return n.ch === 9 && TRIANGLE_NOTES.includes(n.note); }

    // Pistes dont le nom contient « triangle » : toutes leurs notes sont des coups de triangle,
    // quelle que soit la hauteur (ex. une piste extraite d'un enregistrement audio)
    function triangleTracks(parsed) {
        const set = new Set();
        parsed.names.forEach((name, t) => { if (/triangle/i.test(name || '')) set.add(t); });
        return set;
    }

    root.MidiTools = { parseMidi, isTriangle, triangleTracks };
    if (typeof module !== 'undefined') module.exports = root.MidiTools;
})(typeof window !== 'undefined' ? window : globalThis);
