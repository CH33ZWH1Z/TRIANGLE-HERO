/* Lecture d'un MIDI comme musique de jeu.
   - Instruments mélodiques : échantillons General MIDI (soundfont-player + FluidR3_GM).
     Si le chargement échoue (hors ligne), un petit synthé de secours prend le relais.
   - Batterie (canal 10) : synthétisée, sauf le triangle, qui est joué par le joueur. */
(function (root) {
    'use strict';

    const GM = ['acoustic_grand_piano', 'bright_acoustic_piano', 'electric_grand_piano', 'honkytonk_piano', 'electric_piano_1', 'electric_piano_2', 'harpsichord', 'clavinet', 'celesta', 'glockenspiel', 'music_box', 'vibraphone', 'marimba', 'xylophone', 'tubular_bells', 'dulcimer', 'drawbar_organ', 'percussive_organ', 'rock_organ', 'church_organ', 'reed_organ', 'accordion', 'harmonica', 'tango_accordion', 'acoustic_guitar_nylon', 'acoustic_guitar_steel', 'electric_guitar_jazz', 'electric_guitar_clean', 'electric_guitar_muted', 'overdriven_guitar', 'distortion_guitar', 'guitar_harmonics', 'acoustic_bass', 'electric_bass_finger', 'electric_bass_pick', 'fretless_bass', 'slap_bass_1', 'slap_bass_2', 'synth_bass_1', 'synth_bass_2', 'violin', 'viola', 'cello', 'contrabass', 'tremolo_strings', 'pizzicato_strings', 'orchestral_harp', 'timpani', 'string_ensemble_1', 'string_ensemble_2', 'synth_strings_1', 'synth_strings_2', 'choir_aahs', 'voice_oohs', 'synth_choir', 'orchestra_hit', 'trumpet', 'trombone', 'tuba', 'muted_trumpet', 'french_horn', 'brass_section', 'synth_brass_1', 'synth_brass_2', 'soprano_sax', 'alto_sax', 'tenor_sax', 'baritone_sax', 'oboe', 'english_horn', 'bassoon', 'clarinet', 'piccolo', 'flute', 'recorder', 'pan_flute', 'blown_bottle', 'shakuhachi', 'whistle', 'ocarina', 'lead_1_square', 'lead_2_sawtooth', 'lead_3_calliope', 'lead_4_chiff', 'lead_5_charang', 'lead_6_voice', 'lead_7_fifths', 'lead_8_bass__lead', 'pad_1_new_age', 'pad_2_warm', 'pad_3_polysynth', 'pad_4_choir', 'pad_5_bowed', 'pad_6_metallic', 'pad_7_halo', 'pad_8_sweep', 'fx_1_rain', 'fx_2_soundtrack', 'fx_3_crystal', 'fx_4_atmosphere', 'fx_5_brightness', 'fx_6_goblins', 'fx_7_echoes', 'fx_8_scifi', 'sitar', 'banjo', 'shamisen', 'koto', 'kalimba', 'bagpipe', 'fiddle', 'shanai', 'tinkle_bell', 'agogo', 'steel_drums', 'woodblock', 'taiko_drum', 'melodic_tom', 'synth_drum', 'reverse_cymbal', 'guitar_fret_noise', 'breath_noise', 'seashore', 'bird_tweet', 'telephone_ring', 'helicopter', 'applause', 'gunshot'];

    const LOOKAHEAD = 0.6; // secondes programmées à l'avance
    const instrumentCache = new Map(); // nom → Promise<player|null>
    let sharedBus = null; // un seul bus pour toute la musique, coupé net à l'arrêt
    let muffler = null;   // passe-bas : pendant une panne, la sono est coupée, on n'entend que la salle
    function getBus(ac) {
        if (!sharedBus) {
            sharedBus = ac.createGain();
            muffler = ac.createBiquadFilter();
            muffler.type = 'lowpass';
            muffler.frequency.value = 20000;
            sharedBus.connect(muffler).connect(ac.destination);
        }
        return sharedBus;
    }

    function setMuffled(ac, on) {
        if (!muffler) return;
        const now = ac.currentTime;
        muffler.frequency.cancelScheduledValues(now);
        muffler.frequency.setTargetAtTime(on ? 650 : 20000, now, on ? 0.04 : 0.15);
    }

    class MidiSong {
        constructor(parsed, opts = {}) {
            this.parsed = parsed;
            this.duration = parsed.duration;
            const tracks = root.MidiTools.triangleTracks(parsed);
            let times;
            let isTri;
            if (opts.triNotes) {
                // Choix fait chanson par chanson : seulement ces notes de triangle (canal 10) ;
                // les autres restent dans la musique
                isTri = (n) => n.ch === 9 && opts.triNotes.includes(n.note);
            } else if (tracks.size) {
                // Piste nommée « triangle » : chaque note est un coup, quelle que soit sa hauteur
                isTri = (n) => tracks.has(n.track);
            } else {
                // Sinon : triangle General MIDI (canal 10, notes 80 et 81)
                isTri = root.MidiTools.isTriangle;
            }
            // Fin raccourcie (opts.end, en secondes) : aucune note ne démarre après ; celles qui
            // résonnent encore s'éteignent en fondu pendant opts.fade secondes (2 par défaut)
            this.end = opts.end || null;
            this.fade = opts.fade ?? 2;
            if (this.end) this.duration = Math.min(this.duration, this.end + this.fade);
            const inSong = (n) => !this.end || n.time < this.end;
            times = parsed.notes.filter((n) => isTri(n) && inSong(n)).map((n) => n.time);
            // Accords et doublons rapprochés : un seul coup
            times.sort((a, b) => a - b);
            this.hits = [];
            for (const t of times) {
                const last = this.hits[this.hits.length - 1];
                if (last === undefined || t - last > 0.03) this.hits.push(t);
            }
            this.music = parsed.notes.filter((n) => !isTri(n) && inSong(n));
            // Temps de la chanson (pour placer les frettes de la piste sur les vrais temps)
            this.beats = [];
            for (let k = 0; k < 20000; k++) {
                const t = parsed.tickToSec(k * parsed.ppq);
                if (t > this.duration + 3) break;
                this.beats.push(t);
            }
            this.players = {};
            this.cursor = 0;
            this.t0 = 0;
        }

        programsUsed() {
            return [...new Set(this.music.filter((n) => n.ch !== 9).map((n) => n.program))];
        }

        async prepare(ac, onProgress) {
            this.ac = ac;
            this.bus = getBus(ac);
            const progs = this.programsUsed();
            let done = 0;
            await Promise.all(progs.map(async (prog) => {
                const name = GM[prog] || GM[0];
                if (!instrumentCache.has(name)) {
                    instrumentCache.set(name, (root.Soundfont
                        ? root.Soundfont.instrument(ac, name, { soundfont: 'FluidR3_GM', format: 'mp3', destination: this.bus })
                        : Promise.reject(new Error('soundfont-player absent'))).catch(() => null));
                }
                const player = await instrumentCache.get(name);
                this.players[prog] = player;
                onProgress && onProgress(++done, progs.length);
            }));
        }

        start(t0) {
            this.t0 = t0;
            this.cursor = 0;
            // Reste muet jusqu'au départ : les restes d'une partie précédente ne s'entendent pas
            this.bus.gain.cancelScheduledValues(0);
            this.bus.gain.setValueAtTime(0, this.ac.currentTime);
            this.bus.gain.setValueAtTime(0.9, Math.max(this.ac.currentTime, t0 - 0.05));
            if (this.end) {
                this.bus.gain.setValueAtTime(0.9, t0 + this.end);
                this.bus.gain.linearRampToValueAtTime(0, t0 + this.end + this.fade);
            }
        }

        // À appeler à chaque image : programme les notes des prochaines LOOKAHEAD secondes
        schedule() {
            const ac = this.ac;
            const horizon = ac.currentTime - this.t0 + LOOKAHEAD;
            while (this.cursor < this.music.length && this.music[this.cursor].time < horizon) {
                const n = this.music[this.cursor++];
                const when = this.t0 + n.time;
                if (when < ac.currentTime - 0.05) continue; // en retard : on saute
                // Triangles restés dans la musique (ex. le 80 étouffé d'In Your Eyes) : muets.
                // Le seul triangle qu'on entend est celui que le joueur frappe.
                if (n.ch === 9 && (n.note === 80 || n.note === 81)) continue;
                if (n.ch === 9) drum(ac, this.bus, n.note, when, n.vel / 127);
                else {
                    const p = this.players[n.program];
                    if (p) p.play(n.note, when, { duration: Math.max(0.08, n.dur), gain: (n.vel / 127) * 1.6 });
                    else fallbackSynth(ac, this.bus, n, when);
                }
            }
        }

        stop() {
            if (!this.ac) return;
            const now = this.ac.currentTime;
            this.bus.gain.cancelScheduledValues(0);
            this.bus.gain.setValueAtTime(this.bus.gain.value, now);
            this.bus.gain.linearRampToValueAtTime(0, now + 0.08);
            for (const p of Object.values(this.players)) if (p) p.stop(now + 0.1);
            // Le bus garde le gain à 0 jusqu'au prochain start()
            this.cursor = this.music.length;
        }
    }

    /* ---------- Batterie synthétisée ---------- */
    let noiseBuf = null;
    function getNoise(ac) {
        if (!noiseBuf) {
            noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
            const d = noiseBuf.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        return noiseBuf;
    }

    function noiseHit(ac, dest, when, { type, freq, q = 1, decay, amp }) {
        const src = ac.createBufferSource();
        const f = ac.createBiquadFilter();
        const g = ac.createGain();
        src.buffer = getNoise(ac);
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q;
        g.gain.setValueAtTime(amp, when);
        g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
        src.connect(f).connect(g).connect(dest);
        src.start(when, Math.random() * 0.5);
        src.stop(when + decay + 0.02);
    }

    function toneHit(ac, dest, when, { f0, f1, decay, amp, wave = 'sine' }) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = wave;
        o.frequency.setValueAtTime(f0, when);
        o.frequency.exponentialRampToValueAtTime(f1, when + decay * 0.6);
        g.gain.setValueAtTime(amp, when);
        g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
        o.connect(g).connect(dest);
        o.start(when);
        o.stop(when + decay + 0.02);
    }

    function drum(ac, dest, note, when, v) {
        const a = 0.25 + v * 0.75;
        switch (note) {
            case 35: case 36: // grosse caisse
                toneHit(ac, dest, when, { f0: 140, f1: 45, decay: 0.35, amp: 0.9 * a }); break;
            case 37: case 38: case 40: // caisse claire
                toneHit(ac, dest, when, { f0: 220, f1: 160, decay: 0.12, amp: 0.3 * a, wave: 'triangle' });
                noiseHit(ac, dest, when, { type: 'highpass', freq: 1500, decay: 0.18, amp: 0.45 * a }); break;
            case 39: // clap
                noiseHit(ac, dest, when, { type: 'bandpass', freq: 1200, q: 0.8, decay: 0.15, amp: 0.5 * a }); break;
            case 42: case 44: // charleston fermé
                noiseHit(ac, dest, when, { type: 'highpass', freq: 7000, decay: 0.05, amp: 0.25 * a }); break;
            case 46: // charleston ouvert
                noiseHit(ac, dest, when, { type: 'highpass', freq: 6500, decay: 0.35, amp: 0.22 * a }); break;
            case 49: case 52: case 55: case 57: // crash
                noiseHit(ac, dest, when, { type: 'highpass', freq: 4500, decay: 1.4, amp: 0.25 * a }); break;
            case 51: case 53: case 59: // ride
                noiseHit(ac, dest, when, { type: 'bandpass', freq: 8000, q: 2, decay: 0.6, amp: 0.18 * a }); break;
            case 41: case 43: case 45: case 47: case 48: case 50: { // toms
                const f = 80 + (note - 41) * 18;
                toneHit(ac, dest, when, { f0: f * 1.6, f1: f, decay: 0.35, amp: 0.6 * a }); break;
            }
            case 60: case 61: case 62: case 63: case 64: { // bongos / congas
                const f = { 60: 420, 61: 330, 62: 360, 63: 300, 64: 210 }[note];
                toneHit(ac, dest, when, { f0: f * 1.25, f1: f, decay: note === 62 ? 0.08 : 0.22, amp: 0.45 * a }); break;
            }
            case 69: case 70: // cabasa / maracas
                noiseHit(ac, dest, when, { type: 'bandpass', freq: 5500, q: 1.5, decay: 0.07, amp: 0.3 * a }); break;
            case 75: case 76: case 77: // claves / woodblock
                toneHit(ac, dest, when, { f0: note === 75 ? 2500 : 1600, f1: 1400, decay: 0.06, amp: 0.3 * a }); break;
            default:
                noiseHit(ac, dest, when, { type: 'bandpass', freq: 3000, decay: 0.1, amp: 0.15 * a });
        }
    }

    /* ---------- Synthé de secours (sans échantillons) ---------- */
    function fallbackSynth(ac, dest, n, when) {
        const freq = 440 * Math.pow(2, (n.note - 69) / 12);
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = n.program >= 32 && n.program < 40 ? 'triangle' : 'sawtooth';
        o.frequency.value = freq;
        const amp = (n.vel / 127) * 0.08;
        const end = when + Math.max(0.1, n.dur);
        g.gain.setValueAtTime(0.0001, when);
        g.gain.exponentialRampToValueAtTime(amp, when + 0.02);
        g.gain.setValueAtTime(amp, end);
        g.gain.exponentialRampToValueAtTime(0.0001, end + 0.15);
        const f = ac.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 2200;
        o.connect(f).connect(g).connect(dest);
        o.start(when);
        o.stop(end + 0.2);
    }

    async function loadMidiSong(source, opts) {
        const buf = source instanceof ArrayBuffer ? source : await (await fetch(source, { cache: 'no-store' })).arrayBuffer(); // toujours la dernière version du fichier
        return new MidiSong(root.MidiTools.parseMidi(buf), opts);
    }

    /* ---------- Vrai triangle (échantillon General MIDI de la banque FluidR3) ---------- */
    let triBuffer = null;
    function setTriangleBuffer(buf) { triBuffer = buf; }
    function triSample(ac, dest, when, v, opts = {}) {
        if (!triBuffer) return;
        const src = ac.createBufferSource();
        src.buffer = triBuffer;
        src.playbackRate.value = opts.rate || 1;
        const g = ac.createGain();
        g.gain.value = (opts.gain ?? 1) * (0.35 + v * 0.65);
        src.connect(g).connect(dest);
        src.start(when);
        if (opts.dur) { // triangle étouffé : on coupe vite
            g.gain.setValueAtTime(g.gain.value, when + opts.dur);
            g.gain.exponentialRampToValueAtTime(0.0001, when + opts.dur + 0.05);
            src.stop(when + opts.dur + 0.06);
        }
    }

    root.MidiPlayer = { loadMidiSong, setMuffled, setTriangleBuffer, triSample };
})(window);
