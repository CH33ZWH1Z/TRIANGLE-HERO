(() => {
    'use strict';

    /* =====================================================================
       MÉCANIQUE (reprise du jeu d'origine)
       - Score de départ 1000, +100 par note frappée, -100 par note ratée
         ou par frappe dans le vide. Game over quand le score passe sous 0.
       - La note met `noteSpeed` secondes à parcourir la piste (réglable,
         sauvegardé en cookie, min 0.5 s).
       - Apparition toutes les 1000 ms, 750 ms au-delà de 10 000 pts,
         500 ms à partir de 20 000 pts.
       - Fenêtre de frappe : ±60 px autour de la cible, sur une piste de
         référence de 800 px (la note part à -60 px et sort à 100 %).
       - Record sauvegardé en cookie.
       Seule différence : un seul bouton (Espace / clic / toucher).
       ===================================================================== */
    const START_SCORE = 1000;
    const POINTS = 100;
    // Jauge du public (0 = HUÉ, à gauche ; 1 = TING, à droite). Elle part du milieu.
    // Chaque note réussie la fait monter, chaque note ratée ou frappe dans le vide la fait
    // descendre. À zéro, c'est l'échec.
    // Depuis une jauge pleine : 10 notes ratées d'affilée = échec. Depuis le départ : 5.
    const ROCK = { start: 0.5, hit: 0.035, miss: 0.1, whiff: 0.07 };
    // Multiplicateur à la Guitar Hero : ×2 après 10 notes de suite, ×3 après 20, ×4 après 30
    function multiplier() { return Math.min(4, 1 + Math.floor(state.combo / 10)); }
    const LANE_LEN = 860;   // de -60 px à 800 px
    const HIT_POS = 780;    // haut de la zone de frappe (bottom: 20px, 60px de haut)
    const HIT_WINDOW = 60;  // ±60 px
    const NOTE_SPEED = 2;   // secondes pour descendre la piste (valeur par défaut d'origine)

    const SONGS = [
        // Chansons MIDI : chaque coup de triangle (canal 10, notes 80/81) devient une note
        {
            title: 'In Your Eyes', artist: 'Peter Gabriel · MIDI',
            midi: 'songs/PETER_GABRIEL-In_your_eyes.mid',
            // Le MIDI a deux triangles en alternance (« TriangleWave Db5 » dans Signal) :
            // 80 = triangle étouffé, doux, sur les temps ; 81 = triangle ouvert, plus fort, entre les temps.
            // On joue le 81 ; le 80 est retiré de la musique pour qu'on n'entende qu'un seul triangle.
            triNotes: [81],
            // Coupée après le premier bloc de triangle (dernière note à 1:07,1) : la suite a un trou
            // de 73 s sans triangle. Fondu de 2 s, fin à 1:09.
            end: 67.2, fade: 2,
        },
        {
            title: 'Stand By Me', artist: 'Ben E. King · MIDI', midi: 'songs/stand-by-me.mid',
            // Raccourcie : coupée au 1er temps de la mesure 30 (57,2 s), à la fin d'une phrase de
            // 4 mesures ; l'accord résonne et s'éteint en 1,5 s (fin à 58,8 s)
            end: 57.3, fade: 1.5,
        },
        {
            title: 'King of the Hill', artist: 'Thème télé · Expert : panne en pleine rafale',
            midi: 'songs/King%20Of%20The%20Hill%20-%20Theme%20Song.mid',
            // Le triangle joue pendant le break sans batterie (16,73 → 19,87 s).
            // Panne scriptée, accrochée aux notes du triangle (numérotées à partir de 1) : le courant
            // saute juste avant la 10e note, en pleine rafale, et revient juste après la 19e (la dernière).
            // 10 notes à frapper dans le noir, avec seulement 0,6 s de vacillement pour prévenir.
            // Si tu déplaces les notes dans le .mid, la panne suit toute seule.
            cuts: [{ fromNote: 10, toNote: 19, warn: 0.6 }],
        },
        // Les autres .mid du dossier songs/ s'ajoutent automatiquement (voir scanSongs)
    ];

    const state = {
        screen: 'title',
        paused: false,
        score: START_SCORE,
        combo: 0,
        maxCombo: 0,
        hits: 0,
        misses: 0,
        best: parseInt(getCookie('highestScore'), 10) || START_SCORE,
        bestAtStart: 0,
        noteSpeed: NOTE_SPEED,
        interval: 1000,
        spawnT: 0,
        notes: [],
        scroll: 0,
        songIndex: 0,
        midiSong: null, // MidiSong en cours (musique MIDI)
        useChart: false, // true : les notes suivent le triangle du MIDI
        chartIdx: 0,
        t0: 0, // heure audio du début de la chanson
        elapsed: 0, // temps de jeu (chansons MP3)
        power: [], // pannes prévues : { start, end, flashes }
        dark: false, // panne en cours : le score est caché jusqu'au retour du courant
        lightLevel: 1,
        blind: null, // bilan de la panne en cours
        blindHits: 0,
        blindNotes: 0,
        rock: 0.5, // jauge du public (voir ROCK)
    };

    /* ---------- DOM ---------- */
    const $ = (id) => document.getElementById(id);
    const screens = { title: $('title'), story: $('story'), setlist: $('setlist'), pause: $('pause'), results: $('results') };
    const hud = $('hud');
    const scoreEl = $('score');
    const comboEl = $('combo');
    const lightsEl = $('streak-lights');
    const lights = [...lightsEl.children];
    const meterEl = $('meter');
    const portalEl = $('portal');
    const multEl = $('mult');
    const needle = $('needle');
    const hint = $('hint');
    const banner = $('banner');
    const songList = $('song-list');
    const fileInput = $('file-input');

    const music = new Audio();
    music.loop = true;
    music.volume = 0.7;

    /* =====================================================================
       SON : le triangle est synthétisé (partiels inharmoniques)
       ===================================================================== */
    let actx = null;
    let master = null;

    function ensureAudio() {
        if (!actx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            actx = new AC();
            master = actx.createGain();
            master.gain.value = 0.45;
            master.connect(actx.destination);
            loadTriangle();
            loadSample('crowd.mp3').then((b) => { crowdBuf = b; });
            loadSample('missed.mp3').then((b) => { missedBuf = b; });
            loadSample('crowd_gasp.mp3').then((b) => { gaspBuf = b; });
        }
        if (actx.state === 'suspended') actx.resume();
    }

    // Échantillons du dossier rhythm : la foule (crowd.mp3) et le son d'une note ratée (missed.mp3)
    let crowdBuf = null, missedBuf = null, gaspBuf = null, crowdSrc = null;
    async function loadSample(url) {
        try { return await actx.decodeAudioData(await (await fetch(url)).arrayBuffer()); }
        catch (e) { return null; }
    }
    function playBuffer(buf, when, gain, offset = 0) {
        if (!actx || !buf) return null;
        const src = actx.createBufferSource();
        src.buffer = buf;
        const g = actx.createGain();
        g.gain.value = gain;
        src.connect(g).connect(master);
        src.start(when, offset);
        return src;
    }
    // La foule réagit pendant toute la chanson. Elle part dès que la piste apparaît, avant même
    // la musique, et saute le silence du début du fichier (la pause la fige aussi)
    const CROWD_SKIP = 0.5; // secondes de silence au début de crowd.mp3
    function startCrowd() {
        stopCrowd();
        crowdSrc = playBuffer(crowdBuf, actx.currentTime, 1, CROWD_SKIP);
    }
    function stopCrowd() {
        if (crowdSrc) { try { crowdSrc.stop(); } catch (e) {} crowdSrc = null; }
    }
    function sfxMissed() {
        playBuffer(missedBuf, actx ? actx.currentTime : 0, 1.2);
    }

    // Le son du triangle : le vrai échantillon de triangle General MIDI (celui que joue le MIDI)
    let triBuf = null;
    async function loadTriangle() {
        try {
            const data = await (await fetch('sounds/triangle.mp3')).arrayBuffer();
            triBuf = await actx.decodeAudioData(data);
            if (window.MidiPlayer) MidiPlayer.setTriangleBuffer(triBuf);
        } catch (e) { /* pas d'échantillon : on garde le son synthétisé */ }
    }

    // Note réussie : le triangle de la chanson
    function sfxTriangle() {
        if (!actx) return;
        if (!triBuf) { sfxTing(); return; }
        MidiPlayer.triSample(actx, master, actx.currentTime, 0.9, { gain: 1.6 });
    }

    // Frappe dans le vide : triangle strident et désaccordé (deux coups frottés, aigus, durs)
    function sfxStrident() {
        if (!actx) return;
        if (!triBuf) { sfxClonk(); return; }
        const t = actx.currentTime;
        const hp = actx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2500;
        const sh = actx.createWaveShaper();
        const curve = new Float32Array(256);
        for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 6); }
        sh.curve = curve;
        hp.connect(sh).connect(master);
        MidiPlayer.triSample(actx, hp, t, 1, { rate: 1.62, gain: 1.4 });
        MidiPlayer.triSample(actx, hp, t + 0.012, 1, { rate: 1.71, gain: 1.2 });
        MidiPlayer.triSample(actx, hp, t + 0.05, 0.8, { rate: 2.3, gain: 0.8 });
    }

    function sfxTing() {
        if (!actx) return;
        const t0 = actx.currentTime;
        const f0 = 1180 * (1 + (Math.random() - 0.5) * 0.03);
        const partials = [[1, 1, 1.8], [1.004, 0.5, 1.8], [2.71, 0.45, 1.2], [4.98, 0.3, 0.8], [7.6, 0.18, 0.5], [10.3, 0.1, 0.3]];
        for (const [ratio, amp, decay] of partials) {
            const o = actx.createOscillator();
            const g = actx.createGain();
            o.type = 'sine';
            o.frequency.value = f0 * ratio;
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(amp * 0.35, t0 + 0.003);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
            o.connect(g).connect(master);
            o.start(t0);
            o.stop(t0 + decay + 0.05);
        }
        noise(t0, 0.02, 4000, 'highpass', 0.25);
    }

    function sfxClonk() {
        if (!actx) return;
        const t0 = actx.currentTime;
        const o = actx.createOscillator();
        const g = actx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(240, t0);
        o.frequency.exponentialRampToValueAtTime(80, t0 + 0.14);
        g.gain.setValueAtTime(0.4, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        o.connect(g).connect(master);
        o.start(t0);
        o.stop(t0 + 0.2);
        noise(t0, 0.06, 600, 'lowpass', 0.35);
    }

    // Le courant saute : grosse chute de tension
    function sfxPowerDown() {
        if (!actx) return;
        const t0 = actx.currentTime;
        const o = actx.createOscillator();
        const g = actx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(120, t0);
        o.frequency.exponentialRampToValueAtTime(25, t0 + 0.7);
        g.gain.setValueAtTime(0.18, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.75);
        o.connect(g).connect(master);
        o.start(t0);
        o.stop(t0 + 0.8);
        noise(t0, 0.05, 900, 'lowpass', 0.9);
    }

    // Le courant revient : clac + bourdonnement qui monte
    function sfxPowerUp() {
        if (!actx) return;
        const t0 = actx.currentTime;
        noise(t0, 0.04, 1200, 'lowpass', 0.8);
        const o = actx.createOscillator();
        const g = actx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(40, t0);
        o.frequency.exponentialRampToValueAtTime(120, t0 + 0.35);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.1);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
        o.connect(g).connect(master);
        o.start(t0);
        o.stop(t0 + 0.55);
    }

    // Les néons grésillent avant la coupure
    function sfxBuzz(dur) {
        if (!actx) return;
        const t0 = actx.currentTime;
        const o = actx.createOscillator();
        const f = actx.createBiquadFilter();
        const g = actx.createGain();
        o.type = 'sawtooth';
        o.frequency.value = 120;
        f.type = 'bandpass';
        f.frequency.value = 900;
        g.gain.setValueAtTime(0, t0);
        for (let t = 0; t < dur; t += 0.06) g.gain.setValueAtTime(Math.random() < 0.55 ? 0.05 : 0, t0 + t);
        g.gain.setValueAtTime(0, t0 + dur);
        o.connect(f).connect(g).connect(master);
        o.start(t0);
        o.stop(t0 + dur + 0.05);
    }

    function noise(t0, dur, freq, type, amp) {
        const len = Math.ceil(actx.sampleRate * dur);
        const buf = actx.createBuffer(1, len, actx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
        const src = actx.createBufferSource();
        const f = actx.createBiquadFilter();
        const g = actx.createGain();
        src.buffer = buf;
        f.type = type;
        f.frequency.value = freq;
        g.gain.value = amp;
        src.connect(f).connect(g).connect(master);
        src.start(t0);
    }

    /* =====================================================================
       BOUCLE DE JEU
       ===================================================================== */
    let loading = false;
    async function startGame() {
        if (loading) return;
        ensureAudio();
        const song = SONGS[state.songIndex];
        if (state.midiSong) state.midiSong.stop();
        state.midiSong = null;
        music.pause();

        if (song.midi) {
            loading = true;
            try {
                setLoading('Chargement du MIDI…');
                // Fichier du dossier songs/ : relu à chaque partie, pour prendre en compte tes modifications
                if (!song.loaded || typeof song.midi === 'string') song.loaded = await MidiPlayer.loadMidiSong(song.midi, song);
                await song.loaded.prepare(actx, (d, t) => setLoading(`Accordage des instruments ${d}/${t}…`));
                state.midiSong = song.loaded;
            } catch (e) {
                console.error(e);
                setLoading('Impossible de lire ce MIDI', 3000);
                loading = false;
                return;
            }
            loading = false;
            setLoading(null);
        }

        Object.assign(state, {
            paused: false,
            score: START_SCORE,
            combo: 0,
            maxCombo: 0,
            hits: 0,
            misses: 0,
            interval: 1000,
            spawnT: 0,
            notes: [],
            bestAtStart: state.best,
            elapsed: 0,
            dark: false,
            lightLevel: 1,
            blind: null,
            blindHits: 0,
            blindNotes: 0,
            rock: ROCK.start,
        });
        needleV = ROCK.start;
        needleKick = 0;
        hud.classList.remove('power-off');
        setMuffled(false);
        particles.length = 0;
        rings.length = 0;
        popups.length = 0;
        hint.classList.remove('gone');
        banner.classList.remove('show');
        scoreEl.classList.remove('neg');

        $('hud-song').textContent = song.title;
        if (state.midiSong) {
            const ms = state.midiSong;
            state.useChart = ms.hits.length > 0;
            state.chartIdx = 0;
            // Laisser le temps à la première note de descendre la piste
            const lead = state.useChart ? Math.max(1, travelTime() - ms.hits[0] + 0.5) : 1;
            state.t0 = actx.currentTime + lead;
            ms.start(state.t0);
            startCrowd();
            state.power = song.cuts ? scriptedPower(resolveCuts(song.cuts, ms.hits)) : buildPower(ms.duration);
        } else if (song.src || !song.midi) {
            state.power = buildPower(Infinity);
        }
        if (!state.midiSong && song.src) {
            if (song.src !== 'custom') music.src = song.src;
            music.currentTime = 0;
            music.play().catch(() => {});
            if (actx) startCrowd();
        }
        updateHud();
        setScreen('play');
    }

    function travelTime() { return state.noteSpeed * HIT_POS / LANE_LEN; }

    // Temps de la chanson tel qu'on l'ENTEND : l'horloge audio est en avance sur le son réel
    // de la latence de sortie (énorme en Bluetooth), et chaque chanson a son réglage de synchro.
    function playTime() {
        if (!state.midiSong) return state.elapsed;
        return actx.currentTime - state.t0 - audioLatency() - (SONGS[state.songIndex].sync || 0) / 1000;
    }

    function audioLatency() {
        if (!actx) return 0;
        return (actx.outputLatency || 0) + (actx.baseLatency || 0);
    }



    function update(dt) {
        state.elapsed += dt;
        powerTick(playTime());
        if (state.screen !== 'play') return;
        if (state.midiSong) {
            const ms = state.midiSong;
            const songT = playTime();
            ms.schedule();
            if (state.useChart) {
                // Une note par coup de triangle, calée pour toucher la cible pile au bon moment
                while (state.chartIdx < ms.hits.length && ms.hits[state.chartIdx] - travelTime() <= songT) {
                    state.notes.push({ hitT: ms.hits[state.chartIdx++], v: LANE_LEN / state.noteSpeed, pos: 0 });
                }
                for (const n of state.notes) n.pos = HIT_POS + n.v * (songT - n.hitT);
            } else {
                spawnRandom(dt);
            }
            missedNotes();
            if (state.screen === 'play' && songT > ms.duration + 1 && state.notes.length === 0) endGame(false);
            return;
        }
        spawnRandom(dt);
        missedNotes();
    }

    function spawnRandom(dt) {
        // Intervalle d'apparition : même logique que l'original (ne redescend jamais à 1000)
        if (state.score >= 20000) state.interval = 500;
        else if (state.score > 10000 && state.score < 20000) state.interval = 750;

        state.spawnT += dt * 1000;
        while (state.spawnT >= state.interval) {
            state.spawnT -= state.interval;
            // La vitesse est figée à l'apparition, comme l'animation CSS d'origine
            state.notes.push({ pos: 0, v: LANE_LEN / state.noteSpeed, free: true });
        }
        for (const n of state.notes) if (n.free) n.pos += n.v * dt;
    }

    function missedNotes() {
        for (const n of state.notes) {
            if (n.pos >= LANE_LEN && !n.dead) {
                n.dead = true;
                noteMissed();
                if (state.screen !== 'play') return;
            }
        }
        state.notes = state.notes.filter((n) => !n.dead);
    }

    function strike() {
        swing = 1;
        pressFlash = 1;
        // Une frappe = une note : la plus proche de la cible (indispensable pour les doubles-croches,
        // dont les fenêtres de frappe se chevauchent)
        let best = null;
        for (const n of state.notes) {
            const d = Math.abs(n.pos - HIT_POS);
            if (!n.dead && d <= HIT_WINDOW && (!best || d < Math.abs(best.pos - HIT_POS))) best = n;
        }
        if (best) {
            best.dead = true;
            noteHit(best);
            state.notes = state.notes.filter((n) => !n.dead);
        } else {
            whiff();
        }
    }

    /* =====================================================================
       PANNES DE COURANT
       Après ~20 s, le courant coupe : piste, notes et score disparaissent.
       La musique continue (étouffée, la sono est morte) : il faut garder
       le tempo de mémoire. Quelques éclairs de courant laissent entrevoir
       la piste. Au retour de la lumière, on fait les comptes.
       ===================================================================== */
    // Pannes définies par numéros de notes → secondes : coupure à mi-chemin entre la note
    // précédente et la première note dans le noir, retour du courant 0,08 s après la dernière.
    function resolveCuts(cuts, hits) {
        return cuts.map((c) => {
            if (c.fromNote == null) return c;
            const a = Math.max(1, Math.min(c.fromNote, hits.length));
            const b = Math.max(a, Math.min(c.toNote ?? a, hits.length));
            const first = hits[a - 1], prev = a > 1 ? hits[a - 2] : first - 0.4;
            return { start: (prev + first) / 2, end: hits[b - 1] + 0.08, warn: c.warn };
        });
    }

    const FIRST_CUT = 20;  // secondes avant la première panne
    const WARN = 1.6;      // les lumières vacillent avant de couper
    const RELIGHT = 0.45;  // les néons hésitent en se rallumant
    const BLIND_BONUS = 2; // une note réussie dans le noir vaut double

    function rand(a, b) { return a + Math.random() * (b - a); }

    function buildPower(len) {
        const events = [];
        const end = isFinite(len) ? len - 3 : 3600; // le courant revient avant la fin
        let t = FIRST_CUT + rand(0, 2);
        for (let k = 0; t < end - 3; k++) {
            // Les pannes s'allongent au fil de la soirée
            const dur = Math.min(rand(6, 8.5) + k * 1.5, 16);
            const e = { start: t, end: Math.min(t + dur, end), flashes: [] };
            // Des sautes de courant : la piste réapparaît une fraction de seconde
            const nf = k === 0 ? 1 : Math.floor(rand(0, 3));
            for (let i = 0; i < nf; i++) {
                if (e.end - e.start < 4) break;
                e.flashes.push({ t: rand(e.start + 2, e.end - 1.5), d: rand(0.08, 0.2) });
            }
            events.push(e);
            t = e.end + Math.max(7, rand(10, 15) - k);
        }
        return events;
    }

    // Pannes placées à la main pour une chanson : [{ start, end, warn?, flashes? }]
    function scriptedPower(cuts) {
        return cuts.map((c) => ({ start: c.start, end: c.end, warn: c.warn ?? WARN, flashes: c.flashes || [] }));
    }

    function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }

    function powerState(t) {
        for (const e of state.power) {
            const warn = e.warn ?? WARN;
            if (t < e.start - warn) break;
            if (t < e.start) {
                // Vacillement de plus en plus sombre
                const p = (t - (e.start - warn)) / warn;
                const on = hash(Math.floor(t * 15) + e.start) > p * 0.85;
                return { phase: 'warn', level: on ? 1 : 0.15, e };
            }
            if (t < e.end) {
                for (const f of e.flashes) if (t >= f.t && t < f.t + f.d) return { phase: 'off', level: 0.7, e };
                return { phase: 'off', level: 0, e };
            }
            if (t < e.end + RELIGHT) {
                const k = Math.floor((t - e.end) * 16);
                return { phase: 'relight', level: k % 3 === 1 ? 0.2 : 1, e };
            }
        }
        return { phase: 'on', level: 1, e: null };
    }

    function powerTick(t) {
        const ps = powerState(t);
        if (ps.phase === 'warn' && !ps.e.warned) {
            ps.e.warned = true;
            sfxBuzz(ps.e.start - t);
        }
        const dark = ps.phase === 'off';
        if (dark && !state.dark) powerCut(ps.e);
        else if (!dark && state.dark) powerBack();
        state.lightLevel = ps.level;
    }

    const CUT_LINES = [
        'Facture impayée. Garde le tempo !',
        'La compagnie d’électricité a encore frappé.',
        'Quelqu’un a branché une bouilloire.',
        'CandleLight 1, Orchestre 0. Continue !',
        'Le chef d’orchestre a vendu les fusibles.',
    ];
    let cutCount = 0;

    function powerCut() {
        state.dark = true;
        state.blind = { hits: 0, missed: 0, pts: 0 };
        sfxPowerDown();
        playBuffer(gaspBuf, actx ? actx.currentTime : 0, 1); // la foule s'étonne (crowd_gasp.mp3)
        setMuffled(true);
        hud.classList.add('power-off');
        hint.classList.add('gone');
        showBanner('Panne de courant !', cutCount++ === 0 ? 'Compte dans ta tête et frappe à l’aveugle.' : pick(CUT_LINES), true);
    }

    function powerBack() {
        state.dark = false;
        sfxPowerUp();
        setMuffled(false);
        hud.classList.remove('power-off');
        const b = state.blind;
        state.blind = null;
        if (!b) return;
        const notes = b.hits + b.missed;
        state.blindHits += b.hits;
        state.blindNotes += notes;
        const money = (b.pts >= 0 ? '+' : '') + fmtMoney(b.pts);
        showBanner(`${b.hits} / ${notes} dans le noir`, `${money} · ${blindVerdict(b.hits, notes)}`, false);
    }

    function blindVerdict(h, n) {
        if (!n) return 'Personne n’a rien vu.';
        const r = h / n;
        if (r === 1) return 'Le public croit que c’était voulu.';
        if (r >= 0.75) return 'Le métronome humain.';
        if (r >= 0.4) return 'Quelques « ting » égarés.';
        return 'Le public a cru à un raton laveur.';
    }

    function setMuffled(on) {
        if (actx && window.MidiPlayer) MidiPlayer.setMuffled(actx, on);
        music.volume = on ? 0.25 : 0.7;
    }

    function noteHit(n) {
        if (state.dark) {
            // Dans le noir : on entend son triangle, mais on ne sait pas si c'était juste
            state.hits++;
            state.combo++;
            state.maxCombo = Math.max(state.maxCombo, state.combo);
            state.blind.hits++;
            const pts = POINTS * BLIND_BONUS * multiplier();
            state.blind.pts += pts;
            sfxTriangle();
            popup(pick(['TING!', 'TING!', 'DING!', 'TIIING!']), '#e8e05a');
            addScore(pts);
            rockChange(ROCK.hit);
            return;
        }
        state.hits++;
        state.combo++;
        state.maxCombo = Math.max(state.maxCombo, state.combo);
        sfxTriangle();
        hitFX(n);
        propShake = 1;
        popup(pick(['TING!', 'TING!', 'DING!', 'TIIING!']), '#e8e05a');
        if (state.hits >= 3) hint.classList.add('gone');
        milestone(state.combo);
        addScore(POINTS * multiplier());
        rockChange(ROCK.hit);
    }

    function whiff() {
        state.combo = 0;
        state.misses++;
        if (state.dark) {
            sfxStrident(); // dans le noir aussi, une fausse note s'entend et s'affiche
            state.blind.pts -= POINTS;
            popup('CLONK', '#d92626');
            addScore(-POINTS);
            rockChange(-ROCK.whiff);
            return;
        }
        sfxStrident();
        popup('CLONK', '#d92626');
        addScore(-POINTS);
        rockChange(-ROCK.whiff);
    }

    function noteMissed() {
        state.combo = 0;
        state.misses++;
        if (state.dark) {
            state.blind.missed++;
            state.blind.pts -= POINTS;
            sfxMissed();
            popup('RATÉ', '#d92626');
            addScore(-POINTS);
            rockChange(-ROCK.miss);
            return;
        }
        sfxMissed();
        popup('RATÉ', '#d92626');
        addScore(-POINTS);
        rockChange(-ROCK.miss);
    }

    // La jauge bouge à chaque note ; l'aiguille donne un coup sec dans le même sens
    function rockChange(d) {
        if (state.screen !== 'play') return;
        state.rock = clamp(state.rock + d, 0, 1);
        needleKick += d > 0 ? 0.035 : -0.08;
        updateHud();
        if (state.rock <= 0) endGame(true);
    }

    function addScore(points) {
        state.score += points;
        if (state.score > state.best) {
            state.best = state.score;
            setCookie('highestScore', state.best, 365);
        }
        updateHud();
    }

    function endGame(failed) {
        if (state.blind) {
            state.blindHits += state.blind.hits;
            state.blindNotes += state.blind.hits + state.blind.missed;
            state.blind = null;
        }
        state.dark = false;
        hud.classList.remove('power-off');
        setMuffled(false);
        music.pause();
        stopCrowd();
        if (state.midiSong) {
            state.midiSong.stop();
            actx.resume();
        }
        const total = state.hits + state.misses;
        const acc = total ? state.hits / total : 0;
        $('res-title').textContent = failed ? 'Hué par la foule' : 'Concert terminé';
        $('res-sub').textContent = failed
            ? 'Le public t’a sorti de scène. L’orchestre joue maintenant sans triangle.'
            : state.score > START_SCORE
                ? 'Salle comble ! La facture d’électricité est payée… pour ce mois-ci.'
                : 'L’orchestre survit. De justesse. Le courant aussi.';
        $('res-score').textContent = fmtMoney(state.score);
        $('res-blind').textContent = `${state.blindHits} / ${state.blindNotes}`;
        $('res-acc').textContent = Math.round(acc * 100) + ' %';
        $('res-streak').textContent = fmt(state.maxCombo);
        $('res-record').hidden = !(state.best > state.bestAtStart);
        const stars = Math.round(acc * 5);
        $('res-rating').innerHTML = Array.from({ length: 5 }, (_, i) =>
            `<svg viewBox="0 0 100 100"><path d="M16 74 L50 16 L86 84 H26" fill="none" stroke="${i < stars ? '#e6d635' : '#3a3d42'}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        ).join('');
        setScreen('results');
    }

    /* ---------- HUD ---------- */
    let needleV = 0.5;
    let needleKick = 0; // coup sec de l'aiguille à chaque note (se résorbe vite)

    function updateHud() {
        // Afficheur LED : chiffres seulement (le « $ » est gravé à côté)
        scoreEl.textContent = String(state.score);
        scoreEl.classList.toggle('neg', state.score < 0);
        // Compteur mécanique à 3 chiffres
        comboEl.textContent = String(Math.min(state.combo, 999)).padStart(3, '0');
        // Multiplicateur : 10 voyants se remplissent, puis le chiffre monte (×4 maximum)
        const mult = multiplier();
        const progress = mult >= 4 ? 10 : state.combo % 10;
        lights.forEach((l, i) => l.classList.toggle('on', i < progress));
        lightsEl.classList.toggle('full', mult >= 4);
        portalEl.dataset.lv = mult;
        multEl.textContent = '×' + mult;
        $('hud-best').textContent = fmt(state.best);
        meterEl.classList.toggle('danger', state.rock < 0.3);
    }

    const MILESTONES = { 10: 'Le public se réveille', 25: 'Quelqu’un a sorti son briquet', 50: 'Le batteur est jaloux', 100: 'Légende du percussionnisme', 200: 'Le triangle fume', 500: 'Tu as brisé la musique' };
    function milestone(c) {
        const sub = MILESTONES[c] || (c % 100 === 0 ? 'Personne ne t’arrêtera' : null);
        if (sub) showBanner(`Série de ${c} !`, sub, false);
    }

    function showBanner(big, small, dark) {
        $('banner-big').textContent = big;
        $('banner-small').textContent = small;
        banner.classList.toggle('dark', !!dark);
        banner.classList.remove('show');
        void banner.offsetWidth;
        banner.classList.add('show');
    }

    /* ---------- Écrans ---------- */
    function setScreen(name) {
        state.screen = name === 'play' ? 'play' : name;
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
        hud.hidden = !(name === 'play' || name === 'pause');
        if (name === 'pause') state.screen = 'play';
        if (name === 'setlist') {
            renderSetlist();
            scanSongs();
        }
    }

    function pause() {
        if (state.screen !== 'play' || state.paused) return;
        state.paused = true;
        music.pause();
        if (state.midiSong && actx) actx.suspend(); // fige l'horloge audio : MIDI et notes s'arrêtent ensemble
        setScreen('pause');
    }

    function resume() {
        if (!state.paused) return;
        state.paused = false;
        if (state.midiSong) actx.resume();
        else if (SONGS[state.songIndex].src) music.play().catch(() => {});
        setScreen('play');
    }

    let loadingTimer = 0;
    function setLoading(text, hideAfter) {
        const el = $('loading');
        clearTimeout(loadingTimer);
        el.hidden = !text;
        if (text) el.textContent = text;
        if (text && hideAfter) loadingTimer = setTimeout(() => { el.hidden = true; }, hideAfter);
    }

    /* ---------- Détection automatique des MIDI déposés dans songs/ ----------
       Le serveur local (python3 -m http.server) liste le contenu du dossier : on y cherche
       les .mid/.midi qui ne sont pas encore dans SONGS. Les sous-dossiers sont ignorés.
       Sur un hébergeur qui ne liste pas les dossiers, on lit songs/songs.json
       (un simple tableau de noms de fichiers), s'il existe. */
    let scanning = false;
    async function scanSongs() {
        if (scanning) return;
        scanning = true;
        try {
            let files = [];
            try {
                const res = await fetch('songs/', { cache: 'no-store' });
                if (res.ok) {
                    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
                    files = [...doc.querySelectorAll('a[href]')]
                        .map((a) => decodeURIComponent(a.getAttribute('href')))
                        .filter((f) => /\.midi?$/i.test(f) && !f.includes('/'));
                }
            } catch (e) { /* pas de liste de dossier */ }
            if (!files.length) {
                try {
                    const res = await fetch('songs/songs.json', { cache: 'no-store' });
                    if (res.ok) files = (await res.json()).filter((f) => /\.midi?$/i.test(f));
                } catch (e) { /* pas de manifeste */ }
            }
            const known = new Set(SONGS.filter((s) => typeof s.midi === 'string').map((s) => decodeURIComponent(s.midi)));
            const added = files.filter((f) => !known.has('songs/' + f));
            if (!added.length) return;
            const insertAt = SONGS.findIndex((s) => s.src === 'custom');
            const fresh = added.map((f) => ({
                title: f.replace(/\.midi?$/i, ''),
                artist: 'MIDI · trouvé dans songs/',
                midi: 'songs/' + encodeURIComponent(f),
                auto: true,
            }));
            SONGS.splice(insertAt < 0 ? SONGS.length : insertAt, 0, ...fresh);
            if (state.screen === 'setlist') renderSetlist();
        } finally {
            scanning = false;
        }
    }

    function renderSetlist() {
        songList.innerHTML = '';
        SONGS.forEach((s, i) => {
            const li = document.createElement('li');
            li.innerHTML = `<button class="song${i === state.songIndex ? ' sel' : ''}"><span class="num">${i + 1}</span><span class="meta"><span class="t"></span><span class="a"></span></span></button>`;
            li.querySelector('.t').textContent = s.title;
            li.querySelector('.a').textContent = s.artist;
            li.firstChild.addEventListener('click', () => selectSong(i, true));
            songList.appendChild(li);
        });
        $('best-val').textContent = fmt(state.best);
    }

    function selectSong(i, fromClick) {
        state.songIndex = (i + SONGS.length) % SONGS.length;
        const s = SONGS[state.songIndex];
        if (s.src === 'custom' && fromClick) fileInput.click();
        renderSetlist();
    }

    function canStartSelected() {
        const s = SONGS[state.songIndex];
        if (s.src === 'custom') { fileInput.click(); return false; }
        return true;
    }

    fileInput.addEventListener('change', async () => {
        const f = fileInput.files[0];
        fileInput.value = '';
        if (!f) return;
        // La chanson importée devient une entrée normale, juste avant « Ta propre chanson… »
        const title = f.name.replace(/\.[^.]+$/, '');
        let imported;
        if (/\.midi?$/i.test(f.name)) {
            try {
                const loaded = await MidiPlayer.loadMidiSong(await f.arrayBuffer());
                const n = loaded.hits.length;
                imported = {
                    title, midi: true, loaded, imported: true,
                    artist: n ? `MIDI importé · ${n} coups de triangle` : 'MIDI importé · aucun triangle, notes au hasard',
                };
            } catch (e) {
                setLoading('Ce fichier MIDI est illisible', 3000);
                return;
            }
        } else {
            imported = { title, artist: 'Importée', src: URL.createObjectURL(f), imported: true };
        }
        const idx = SONGS.findIndex((s) => s.imported);
        if (idx >= 0) {
            if (SONGS[idx].src) URL.revokeObjectURL(SONGS[idx].src);
            SONGS[idx] = imported;
        } else {
            SONGS.splice(SONGS.length - 1, 0, imported);
        }
        state.songIndex = SONGS.indexOf(imported);
        renderSetlist();
    });

    $('wipe').addEventListener('click', () => {
        state.best = START_SCORE;
        setCookie('highestScore', state.best, 365);
        $('best-val').textContent = fmt(state.best);
    });
    $('play-btn').addEventListener('click', () => { if (canStartSelected()) startGame(); });
    $('pause-btn').addEventListener('click', pause);
    $('resume-btn').addEventListener('click', resume);
    $('quit-btn').addEventListener('click', () => { state.paused = false; endGame(false); });
    $('retry-btn').addEventListener('click', startGame);
    $('menu-btn').addEventListener('click', () => setScreen('setlist'));
    screens.title.addEventListener('click', () => { ensureAudio(); setScreen('story'); });
    $('story-btn').addEventListener('click', () => setScreen('setlist'));

    /* ---------- Entrées : un seul bouton ---------- */
    function mainButton() {
        if (state.screen === 'title') { ensureAudio(); setScreen('story'); }
        else if (state.screen === 'story') setScreen('setlist');
        else if (state.screen === 'setlist') { if (canStartSelected()) startGame(); }
        else if (state.screen === 'play') { state.paused ? resume() : strike(); }
        else if (state.screen === 'results') startGame();
    }

    window.addEventListener('keydown', (e) => {
        if (e.code === 'Space' || e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) mainButton();
        } else if (e.key === 'Enter') {
            if (state.screen !== 'play') { e.preventDefault(); mainButton(); }
        } else if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
            if (state.screen === 'play') state.paused ? resume() : pause();
        } else if (state.screen === 'setlist' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            selectSong(state.songIndex + (e.key === 'ArrowUp' ? -1 : 1), false);
        }
    });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') e.preventDefault(); });

    canvas().addEventListener('pointerdown', (e) => {
        if (state.screen === 'play' && !state.paused) { e.preventDefault(); strike(); }
    });

    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

    /* =====================================================================
       RENDU
       ===================================================================== */
    function canvas() { return $('stage'); }
    const cv = canvas();
    const ctx = cv.getContext('2d');
    const hwCanvas = document.createElement('canvas');
    const hctx = hwCanvas.getContext('2d');
    const bgCanvas = document.createElement('canvas');
    const vigCanvas = document.createElement('canvas');

    let W = 0, H = 0, DPR = 1;
    const L = { cx: 0, targetY: 0, horizon: 0, halfW: 0 };
    const D = 260; // profondeur de la perspective

    let crowd = [];
    let bokeh = [];
    const particles = [];
    const rings = [];
    const flames = [];
    const popups = [];
    let swing = 0, pressFlash = 0, hitFlash = 0, propShake = 0, excitement = 0.5;
    let time = 0;

    function proj(d) {
        const s = 1 / (1 + d / D);
        return { s, y: L.horizon + (L.targetY - L.horizon) * s, hw: L.halfW * s };
    }

    function resize() {
        DPR = Math.min(2, window.devicePixelRatio || 1);
        W = window.innerWidth;
        H = window.innerHeight;
        for (const c of [cv, hwCanvas, bgCanvas, vigCanvas]) {
            c.width = Math.round(W * DPR);
            c.height = Math.round(H * DPR);
        }
        cv.style.width = W + 'px';
        cv.style.height = H + 'px';
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
        hctx.setTransform(DPR, 0, 0, DPR, 0, 0);

        const mobile = W < 760;
        L.cx = W / 2;
        L.targetY = H * (mobile ? 0.82 : 0.83);
        L.horizon = -0.1 * H;
        L.halfW = Math.min(mobile ? W * 0.34 : 175, H * 0.24);
        if (!window.TH3D) document.documentElement.style.setProperty('--hw', Math.round(L.halfW * 1.25) + 'px');

        buildBackground();
        buildCrowd();
        buildBokeh();
        buildHighwayArt();
    }

    function buildBackground() {
        const c = bgCanvas.getContext('2d');
        c.setTransform(DPR, 0, 0, DPR, 0, 0);
        const g = c.createRadialGradient(W / 2, H * 0.25, 0, W / 2, H * 0.25, Math.max(W, H) * 0.9);
        g.addColorStop(0, '#3d1233');
        g.addColorStop(0.45, '#170714');
        g.addColorStop(1, '#050307');
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);

        // Fond de scène : rideau d'enceintes
        const stageTop = H * 0.12, stageBot = H * 0.72;
        c.fillStyle = 'rgba(0,0,0,.35)';
        for (let x = 0; x < W; x += 90) {
            c.fillRect(x + 6, stageTop + 30, 78, stageBot - stageTop - 30);
        }
        c.strokeStyle = 'rgba(255,255,255,.04)';
        c.lineWidth = 1;
        for (let x = 0; x < W; x += 90) {
            for (let y = stageTop + 40; y < stageBot; y += 60) {
                c.beginPath();
                c.arc(x + 45, y + 20, 18, 0, Math.PI * 2);
                c.stroke();
            }
        }

        // Rampe de lumières (truss)
        const ty = H * 0.05;
        c.fillStyle = '#16121b';
        c.fillRect(0, ty, W, 16);
        c.strokeStyle = '#2b2433';
        c.lineWidth = 2;
        c.strokeRect(-2, ty, W + 4, 16);
        c.beginPath();
        for (let x = 0; x < W; x += 16) {
            c.moveTo(x, ty);
            c.lineTo(x + 8, ty + 16);
            c.lineTo(x + 16, ty);
        }
        c.stroke();
        for (const fx of spotXs()) {
            c.fillStyle = '#0d0a10';
            c.beginPath();
            c.moveTo(fx - 12, ty + 14);
            c.lineTo(fx + 12, ty + 14);
            c.lineTo(fx + 8, ty + 34);
            c.lineTo(fx - 8, ty + 34);
            c.closePath();
            c.fill();
        }

        // Vignette
        const v = vigCanvas.getContext('2d');
        v.setTransform(DPR, 0, 0, DPR, 0, 0);
        v.clearRect(0, 0, W, H);
        const vg = v.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.85);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,.75)');
        v.fillStyle = vg;
        v.fillRect(0, 0, W, H);
    }

    function spotXs() { return [0.12, 0.36, 0.64, 0.88].map((f) => f * W); }

    function buildCrowd() {
        crowd = [];
        for (let row = 0; row < 2; row++) {
            const step = row ? 26 : 32;
            for (let x = -10; x < W + 20; x += step) {
                crowd.push({
                    row,
                    x: x + Math.random() * step * 0.6,
                    h: H * (row ? 0.07 : 0.1) + Math.random() * H * 0.04,
                    r: (row ? 8 : 11) + Math.random() * 4,
                    ph: Math.random() * Math.PI * 2,
                    arms: Math.random(),
                });
            }
        }
    }

    /* Art de la piste façon collage de rue : taches camouflage, éclairs sombres sur les bords,
       étoile violette et volutes, grand triangle au pochoir. Il défile avec la piste. */
    const ART_PERIOD = 1800;
    let highwayArt = [];
    function buildHighwayArt() {
        let seed = 7;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const art = [];
        const camo = ['42,45,38', '36,33,30', '48,51,58', '30,34,28'];
        for (let i = 0; i < 16; i++) {
            const u0 = -0.85 + rnd() * 1.7, d0 = rnd() * ART_PERIOD;
            const ru = 0.14 + rnd() * 0.22, rd = 40 + rnd() * 70;
            const pts = [];
            for (let k = 0; k < 11; k++) {
                const a = (k / 11) * Math.PI * 2, r = 0.65 + rnd() * 0.45;
                pts.push([u0 + Math.cos(a) * ru * r, d0 + Math.sin(a) * rd * r]);
            }
            art.push({ kind: 'blob', pts, fill: `rgba(${camo[i % camo.length]},${0.55 + rnd() * 0.35})` });
        }
        // éclairs sur les bords
        for (let i = 0; i < 4; i++) {
            const side = i % 2 ? 1 : -1, d0 = 200 + i * 430;
            const z = [[0, 0], [0.1, 40], [0.02, 44], [0.13, 95], [0.0, 52], [0.07, 48], [-0.03, 0]];
            art.push({ kind: 'bolt', pts: z.map(([du, dd]) => [side * (0.9 - du), d0 + dd * 1.6]), fill: 'rgba(8,8,10,.9)', stroke: 'rgba(110,116,124,.45)' });
        }
        // grand triangle au pochoir
        const tri = [];
        [[-0.55, 1240], [0, 1520], [0.55, 1240], [-0.38, 1240]].forEach((q) => tri.push(q));
        art.push({ kind: 'stencil', pts: tri, stroke: 'rgba(230,214,53,.10)' });
        // étoile violette + volutes
        const star = [];
        for (let k = 0; k < 10; k++) {
            const a = -Math.PI / 2 + (k / 10) * Math.PI * 2, r = k % 2 ? 0.09 : 0.22;
            star.push([-0.5 + Math.cos(a) * r, 620 + Math.sin(a) * r * 260]);
        }
        art.push({ kind: 'star', pts: star, fill: 'rgba(200,66,245,.38)', stroke: 'rgba(10,6,14,.8)' });
        for (let j = 0; j < 3; j++) {
            const sw = [];
            for (let k = 0; k <= 24; k++) {
                const t = k / 24;
                sw.push([-0.25 + t * 0.9, 560 + j * 34 + Math.sin(t * Math.PI * 3 + j) * 18]);
            }
            art.push({ kind: 'line', pts: sw, stroke: `rgba(200,66,245,${0.22 - j * 0.05})` });
        }
        highwayArt = art;
    }

    function buildBokeh() {
        const cols = ['255,190,90', '255,90,170', '120,180,255', '255,140,60'];
        bokeh = Array.from({ length: 34 }, () => ({
            x: Math.random() * W,
            y: H * 0.1 + Math.random() * H * 0.55,
            r: 6 + Math.random() * 34,
            c: cols[Math.floor(Math.random() * cols.length)],
            a: 0.04 + Math.random() * 0.12,
            ph: Math.random() * 6.28,
        }));
    }

    /* ---------- Triangle (l'instrument) ---------- */
    function triPath(c, x, baseY, size) {
        const h = size * 0.866;
        const ay = baseY - h, lx = x - size / 2, rx = x + size / 2;
        const g = 0.14; // ouverture au coin inférieur gauche
        c.beginPath();
        c.moveTo(lx + (x - lx) * g, baseY + (ay - baseY) * g);
        c.lineTo(x, ay);
        c.lineTo(rx, baseY);
        c.lineTo(lx + size * g, baseY);
    }

    function drawTriangle(c, x, baseY, size, o = {}) {
        const h = size * 0.866;
        const lw = Math.max(1.5, size * (o.lw || 0.11));
        c.save();
        c.globalAlpha = o.alpha ?? 1;
        c.lineJoin = 'round';
        c.lineCap = 'round';

        if (o.string !== false) {
            c.beginPath();
            c.moveTo(x, baseY - h);
            c.lineTo(x, baseY - h - size * (o.stringLen || 0.2));
            c.strokeStyle = 'rgba(225,215,200,.55)';
            c.lineWidth = Math.max(1, size * 0.022);
            c.stroke();
        }

        if (o.ghost) {
            triPath(c, x, baseY, size);
            c.lineWidth = lw;
            c.strokeStyle = o.color || 'rgba(255,240,210,.35)';
            if (o.glow) { c.shadowColor = 'rgba(255,200,90,.9)'; c.shadowBlur = o.glow; }
            c.stroke();
            c.restore();
            return;
        }

        // contour sombre épais
        triPath(c, x, baseY, size);
        c.lineWidth = lw + Math.max(3, size * 0.07);
        c.strokeStyle = '#0b0b0c';
        if (o.glow) { c.shadowColor = o.glowColor || 'rgba(230,214,53,.9)'; c.shadowBlur = o.glow; }
        c.stroke();
        c.shadowBlur = 0;

        // biseau métallique
        const bev = c.createLinearGradient(x - size / 2, baseY - h, x + size / 2, baseY);
        bev.addColorStop(0, '#e6e8ec');
        bev.addColorStop(0.5, '#6e747c');
        bev.addColorStop(1, '#c9ccd2');
        triPath(c, x, baseY, size);
        c.lineWidth = lw + Math.max(1.5, size * 0.03);
        c.strokeStyle = bev;
        c.stroke();

        // corps jaune laqué
        const gr = c.createLinearGradient(x - size / 2, baseY - h, x + size / 2, baseY);
        gr.addColorStop(0, '#fff9a8');
        gr.addColorStop(0.3, '#e6d635');
        gr.addColorStop(0.5, '#fffbd0');
        gr.addColorStop(0.75, '#a89a14');
        gr.addColorStop(1, '#f2e86a');
        triPath(c, x, baseY, size);
        c.lineWidth = lw;
        c.strokeStyle = gr;
        c.stroke();

        // reflet spéculaire
        triPath(c, x, baseY, size);
        c.lineWidth = Math.max(1, lw * 0.22);
        c.strokeStyle = 'rgba(255,255,255,.85)';
        c.setLineDash([size * 0.25, size * 0.18]);
        c.stroke();
        c.restore();
    }

    /* ---------- Scène ---------- */
    function drawStage(dt) {
        ctx.drawImage(bgCanvas, 0, 0, W, H);

        // Bokeh
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const b of bokeh) {
            const a = b.a * (0.6 + 0.4 * Math.sin(time * 0.7 + b.ph)) * (0.6 + excitement * 0.6);
            const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
            g.addColorStop(0, `rgba(${b.c},${a})`);
            g.addColorStop(1, `rgba(${b.c},0)`);
            ctx.fillStyle = g;
            ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
        }

        // Projecteurs
        const cols = ['255,60,160', '255,180,60', '90,170,255', '255,120,40'];
        const ty = H * 0.05 + 34;
        spotXs().forEach((sx, i) => {
            const ang = Math.PI / 2 + Math.sin(time * (0.45 + i * 0.07) + i * 1.7) * 0.38;
            const len = H * 1.1, spread = 0.12;
            const x1 = sx + Math.cos(ang - spread) * len, y1 = ty + Math.sin(ang - spread) * len;
            const x2 = sx + Math.cos(ang + spread) * len, y2 = ty + Math.sin(ang + spread) * len;
            const g = ctx.createLinearGradient(sx, ty, sx + Math.cos(ang) * len, ty + Math.sin(ang) * len);
            const a = 0.1 + excitement * 0.14 + hitFlash * 0.06;
            g.addColorStop(0, `rgba(${cols[i]},${a})`);
            g.addColorStop(1, `rgba(${cols[i]},0)`);
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(sx, ty);
            ctx.lineTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.closePath();
            ctx.fill();
        });
        ctx.restore();

        // Triangles géants suspendus de chaque côté de la scène
        if (W >= 900) {
            const size = Math.min(H * 0.26, W * 0.13);
            [[W * 0.15, 1], [W * 0.85, -1]].forEach(([px, dir]) => {
                const top = H * 0.05 + 16;
                const apexY = H * 0.2;
                const sway = Math.sin(time * 0.8 * dir) * 0.04 + propShake * Math.sin(time * 70) * 0.05;
                const glow = ctx.createRadialGradient(px, apexY + size * 0.55, 0, px, apexY + size * 0.55, size * 1.3);
                glow.addColorStop(0, `rgba(255,190,80,${0.12 + propShake * 0.25})`);
                glow.addColorStop(1, 'rgba(255,190,80,0)');
                ctx.fillStyle = glow;
                ctx.fillRect(px - size * 1.3, apexY - size * 0.75, size * 2.6, size * 2.6);
                ctx.strokeStyle = 'rgba(200,190,180,.35)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(px, top);
                ctx.lineTo(px, apexY);
                ctx.stroke();
                ctx.save();
                ctx.translate(px, apexY);
                ctx.rotate(sway);
                drawTriangle(ctx, 0, size * 0.866, size, { string: false, lw: 0.09, glow: 10 + propShake * 30, alpha: 0.9 });
                ctx.restore();
            });
        }

        drawCrowd();
    }

    function drawCrowd() {
        const bounce = 2 + excitement * 12;
        const armUp = excitement;
        for (const p of crowd) {
            const by = H + 4;
            const bob = Math.abs(Math.sin(time * Math.PI * (1.6 + p.arms * 0.4) + p.ph)) * bounce * (p.row ? 0.7 : 1);
            const top = by - p.h - bob;
            ctx.fillStyle = p.row ? '#0b0710' : '#040205';
            // corps
            ctx.beginPath();
            ctx.moveTo(p.x - p.r * 1.5, by);
            ctx.lineTo(p.x - p.r * 1.3, top + p.r * 0.8);
            ctx.quadraticCurveTo(p.x, top + p.r * 0.2, p.x + p.r * 1.3, top + p.r * 0.8);
            ctx.lineTo(p.x + p.r * 1.5, by);
            ctx.fill();
            // tête
            ctx.beginPath();
            ctx.arc(p.x, top - p.r * 0.4, p.r, 0, Math.PI * 2);
            ctx.fill();
            // bras levés quand la foule s'excite
            if (p.arms < 0.25 + armUp * 0.5) {
                ctx.strokeStyle = ctx.fillStyle;
                ctx.lineWidth = p.r * 0.55;
                ctx.lineCap = 'round';
                const lift = p.h * (0.45 + 0.25 * Math.sin(time * 6 + p.ph));
                ctx.beginPath();
                ctx.moveTo(p.x - p.r, top + p.r);
                ctx.lineTo(p.x - p.r * 1.8, top - lift);
                if (p.arms < 0.2 + armUp * 0.3) {
                    ctx.moveTo(p.x + p.r, top + p.r);
                    ctx.lineTo(p.x + p.r * 1.8, top - lift);
                }
                ctx.stroke();
            }
        }
        // éclairage de la foule depuis la scène
        const g = ctx.createLinearGradient(0, H * 0.78, 0, H);
        g.addColorStop(0, 'rgba(255,140,60,0)');
        g.addColorStop(1, `rgba(255,120,50,${0.04 + excitement * 0.06})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, H * 0.78, W, H * 0.22);
    }

    /* ---------- Piste ---------- */
    function railColor() {
        if (state.screen === 'play' && state.rock < 0.3) return '224,65,47';
        if (state.combo >= 20) return '200,66,245';
        return '230,214,53';
    }

    function drawHighway() {
        const c = hctx;
        c.clearRect(0, 0, W, H);
        const far = proj(900), near = proj(-60);
        const cx = L.cx;

        // Corps de la piste
        c.beginPath();
        c.moveTo(cx - far.hw, far.y);
        c.lineTo(cx + far.hw, far.y);
        c.lineTo(cx + near.hw, near.y);
        c.lineTo(cx - near.hw, near.y);
        c.closePath();
        const g = c.createLinearGradient(0, far.y, 0, near.y);
        g.addColorStop(0, '#121214');
        g.addColorStop(1, '#1f1f23');
        c.fillStyle = g;
        c.fill();

        // Art grunge qui défile
        c.save();
        c.clip();
        const at = (u, d) => { const p = proj(d); return [cx + u * p.hw, p.y]; };
        const scrollOff = state.scroll % ART_PERIOD;
        for (const rep of [-1, 0, 1]) {
            const shift = rep * ART_PERIOD - scrollOff;
            for (const m of highwayArt) {
                const pts = m.pts.map(([u, d]) => [u, d + shift]);
                if (pts.every(([, d]) => d < -80 || d > 950)) continue;
                c.beginPath();
                pts.forEach(([u, d], i) => {
                    const [x, y] = at(u, Math.max(-80, d));
                    if (i) c.lineTo(x, y); else c.moveTo(x, y);
                });
                if (m.kind === 'line' || m.kind === 'stencil') {
                    c.lineWidth = m.kind === 'stencil' ? 9 : 3;
                    c.lineJoin = 'round';
                    c.lineCap = 'round';
                    c.strokeStyle = m.stroke;
                    c.stroke();
                    continue;
                }
                c.closePath();
                c.fillStyle = m.fill;
                c.fill();
                if (m.stroke) { c.lineWidth = 1.5; c.strokeStyle = m.stroke; c.stroke(); }
            }
        }

        // Barres de mesure qui défilent
        const spacing = 120;
        const off = state.scroll % spacing;
        const base = Math.floor(state.scroll / spacing);
        for (let k = 0; k < 10; k++) {
            const d = k * spacing - off;
            if (d < -60 || d > 900) continue;
            const p = proj(d);
            const strong = (base + k) % 4 === 0;
            c.strokeStyle = strong ? 'rgba(225,228,232,.42)' : 'rgba(225,228,232,.14)';
            c.lineWidth = Math.max(1, (strong ? 4 : 2) * p.s);
            c.beginPath();
            c.moveTo(cx - p.hw, p.y);
            c.lineTo(cx + p.hw, p.y);
            c.stroke();
        }

        c.restore();

        // Rails en métal biseauté, avec une rainure sombre et un filet de couleur (danger / série)
        const rc = railColor();
        const railQuad = (s, u0, u1, fill) => {
            c.beginPath();
            c.moveTo(cx + s * far.hw * u0, far.y);
            c.lineTo(cx + s * far.hw * u1, far.y);
            c.lineTo(cx + s * near.hw * u1, near.y);
            c.lineTo(cx + s * near.hw * u0, near.y);
            c.closePath();
            c.fillStyle = fill;
            c.fill();
        };
        for (const s of [-1, 1]) {
            const mg = c.createLinearGradient(cx + s * near.hw, 0, cx + s * near.hw * 1.14, 0);
            mg.addColorStop(0, '#3a3f46');
            mg.addColorStop(0.35, '#c9ccd2');
            mg.addColorStop(0.6, '#6e747c');
            mg.addColorStop(1, '#26292e');
            railQuad(s, 1.0, 1.14, mg);
            railQuad(s, 0.97, 1.0, '#0b0b0c');      // rainure intérieure
            railQuad(s, 1.14, 1.17, '#0b0b0c');     // arête extérieure
            c.save();
            c.shadowColor = `rgba(${rc},.9)`;
            c.shadowBlur = 8 + pressFlash * 10;
            c.strokeStyle = `rgba(${rc},${0.55 + pressFlash * 0.4})`;
            c.lineWidth = 2;
            c.beginPath();
            c.moveTo(cx + s * far.hw * 0.985, far.y);
            c.lineTo(cx + s * near.hw * 0.985, near.y);
            c.stroke();
            c.restore();
        }

        // Fondu en haut de la piste
        c.save();
        c.globalCompositeOperation = 'destination-in';
        const fade = c.createLinearGradient(0, far.y, 0, far.y + (L.targetY - far.y) * 0.4);
        fade.addColorStop(0, 'rgba(0,0,0,0)');
        fade.addColorStop(1, 'rgba(0,0,0,1)');
        c.fillStyle = fade;
        c.fillRect(0, 0, W, H);
        c.restore();

        ctx.drawImage(hwCanvas, 0, 0, W, H);
    }

    function targetGeom() {
        const p = proj(0);
        const size = p.hw * 0.95;
        return { p, size, h: size * 0.866 };
    }

    function drawTarget() {
        const { p, size, h } = targetGeom();
        const cx = L.cx;
        const rx = p.hw * 0.92, ry = rx * 0.28;

        const lift = ry * 0.55; // épaisseur du palet
        ctx.save();
        // ombre portée
        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.beginPath();
        ctx.ellipse(cx + 4, p.y + lift + 5, rx * 1.04, ry * 1.04, 0, 0, Math.PI * 2);
        ctx.fill();
        // flanc métallique
        const side = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
        side.addColorStop(0, '#26292e');
        side.addColorStop(0.3, '#9aa0a8');
        side.addColorStop(0.55, '#4a5058');
        side.addColorStop(1, '#1b1b1e');
        ctx.fillStyle = side;
        ctx.beginPath();
        ctx.ellipse(cx, p.y + lift, rx, ry, 0, 0, Math.PI);
        ctx.lineTo(cx - rx, p.y);
        ctx.ellipse(cx, p.y, rx, ry, 0, Math.PI, 0, true);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#0b0b0c';
        ctx.stroke();
        // dessus : bord jaune
        const rimG = ctx.createLinearGradient(0, p.y - ry, 0, p.y + ry);
        rimG.addColorStop(0, '#fff9a8');
        rimG.addColorStop(0.5, '#e6d635');
        rimG.addColorStop(1, '#8a7d12');
        ctx.fillStyle = rimG;
        ctx.beginPath();
        ctx.ellipse(cx, p.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // biseau argent
        ctx.strokeStyle = '#c9ccd2';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(cx, p.y, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2);
        ctx.stroke();
        // centre sombre, qui s'allume blanc à la frappe
        const glow = Math.min(1, pressFlash * 0.9 + hitFlash * 0.8);
        const core = ctx.createRadialGradient(cx, p.y - ry * 0.2, 0, cx, p.y, rx * 0.74);
        core.addColorStop(0, `rgba(${Math.round(20 + 235 * glow)},${Math.round(20 + 235 * glow)},${Math.round(22 + 210 * glow)},1)`);
        core.addColorStop(0.6, glow > 0.05 ? `rgba(255,245,170,${glow})` : '#141416');
        core.addColorStop(1, '#0b0b0c');
        ctx.fillStyle = core;
        ctx.beginPath();
        ctx.ellipse(cx, p.y, rx * 0.74, ry * 0.74, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0b0b0c';
        ctx.lineWidth = 2;
        ctx.stroke();
        if (glow > 0.05) {
            ctx.globalCompositeOperation = 'lighter';
            const halo = ctx.createRadialGradient(cx, p.y, 0, cx, p.y, rx * 1.3);
            halo.addColorStop(0, `rgba(255,250,200,${glow * 0.55})`);
            halo.addColorStop(1, 'rgba(255,250,200,0)');
            ctx.fillStyle = halo;
            ctx.fillRect(cx - rx * 1.3, p.y - rx * 1.3, rx * 2.6, rx * 2.6);
        }
        ctx.restore();

        // Triangle fantôme = la cible
        drawTriangle(ctx, cx, p.y, size, {
            ghost: true,
            lw: 0.08,
            color: `rgba(255,${245 - pressFlash * 20},${170 - pressFlash * 120},${0.28 + pressFlash * 0.6})`,
            glow: pressFlash * 20,
            stringLen: 0.15,
        });
        return { size, h };
    }

    function drawNotes() {
        // Panne totale : les notes ne sont pas dessinées du tout (sinon leur reflet doré transparaît)
        if (state.screen === 'play' && state.dark && state.lightLevel === 0) return;
        const cx = L.cx;
        // du plus loin au plus proche
        for (const n of state.notes) {
            const d = HIT_POS - n.pos;
            if (d > 900) continue;
            const p = proj(d);
            const size = p.hw * 0.95;
            const alpha = clamp((900 - d) / 160, 0, 1) * (d < -HIT_WINDOW ? 0.45 : 1);
            ctx.save();
            ctx.globalAlpha = alpha * 0.55;
            ctx.fillStyle = '#000';
            ctx.beginPath();
            ctx.ellipse(cx, p.y, size * 0.55, size * 0.12, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            const inWindow = Math.abs(d) <= HIT_WINDOW;
            drawTriangle(ctx, cx, p.y, size, { alpha, glow: inWindow ? 18 : 6 * p.s, stringLen: 0.15 });
        }
    }

    function drawBeater(tg) {
        const { p } = targetGeom();
        const cx = L.cx;
        const contact = { x: cx + tg.size * 0.25, y: p.y - tg.h * 0.5 };
        const pivot = { x: cx + p.hw * 1.35, y: p.y + tg.h * 0.05 };
        const dx = contact.x - pivot.x, dy = contact.y - pivot.y;
        const len = Math.hypot(dx, dy) * 1.05;
        const aHit = Math.atan2(dy, dx);
        const aRest = aHit + 0.55;
        const k = easeOut(swing);
        const a = aRest + (aHit - aRest) * k;
        const ux = Math.cos(a), uy = Math.sin(a);
        ctx.save();
        ctx.lineCap = 'round';
        // poignée
        ctx.strokeStyle = '#140f18';
        ctx.lineWidth = Math.max(4, tg.size * 0.075);
        ctx.beginPath();
        ctx.moveTo(pivot.x - ux * len * 0.08, pivot.y - uy * len * 0.08);
        ctx.lineTo(pivot.x + ux * len * 0.3, pivot.y + uy * len * 0.3);
        ctx.stroke();
        // tige
        ctx.strokeStyle = '#d9d2e0';
        ctx.lineWidth = Math.max(2, tg.size * 0.035);
        ctx.beginPath();
        ctx.moveTo(pivot.x + ux * len * 0.3, pivot.y + uy * len * 0.3);
        ctx.lineTo(pivot.x + ux * len, pivot.y + uy * len);
        ctx.stroke();
        ctx.restore();
    }

    /* ---------- Effets ---------- */
    function hitFX() {
        const { p, size, h } = targetGeom();
        hitFlash = 1;
        if (window.TH3D) { window.TH3D.hit(); return; }
        rings.push({ life: 0 });
        for (let i = 0; i < 18; i++) {
            flames.push({
                x: L.cx + (Math.random() - 0.5) * size * 0.9,
                y: p.y - Math.random() * h * 0.2,
                vx: (Math.random() - 0.5) * 60,
                vy: -(160 + Math.random() * 260),
                life: 0,
                max: 0.3 + Math.random() * 0.3,
                r: size * (0.12 + Math.random() * 0.14),
            });
        }
        for (let i = 0; i < 34; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
            const sp = 200 + Math.random() * 520;
            particles.push({
                x: L.cx + (Math.random() - 0.5) * size * 0.8,
                y: p.y - h * Math.random() * 0.8,
                vx: Math.cos(a) * sp,
                vy: Math.sin(a) * sp,
                life: 0,
                max: 0.35 + Math.random() * 0.4,
                c: Math.random() < 0.3 ? '255,245,122' : '255,140,0',
            });
        }
    }

    function popup(text, color) {
        if (window.TH3D) { window.TH3D.popup(text, color); return; }
        const { p, h } = targetGeom();
        popups.push({ text, color, x: L.cx + (Math.random() - 0.5) * 40, y: p.y - h - 30, life: 0 });
    }

    function drawFX(dt) {
        const { p, size } = targetGeom();
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = rings.length - 1; i >= 0; i--) {
            const r = rings[i];
            r.life += dt;
            const t = r.life / 0.45;
            if (t >= 1) { rings.splice(i, 1); continue; }
            drawTriangle(ctx, L.cx, p.y + size * 0.25 * t, size * (1 + t * 1.2), {
                ghost: true, string: false, lw: 0.04, color: `rgba(255,245,122,${(1 - t) * 0.8})`,
            });
        }
        for (let i = flames.length - 1; i >= 0; i--) {
            const f = flames[i];
            f.life += dt;
            if (f.life >= f.max) { flames.splice(i, 1); continue; }
            f.x += f.vx * dt;
            f.y += f.vy * dt;
            const t = f.life / f.max, r = f.r * (1 - t * 0.5);
            const fg = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
            fg.addColorStop(0, `rgba(255,245,122,${1 - t})`);
            fg.addColorStop(0.45, `rgba(255,140,0,${(1 - t) * 0.8})`);
            fg.addColorStop(1, 'rgba(255,90,0,0)');
            ctx.fillStyle = fg;
            ctx.beginPath();
            ctx.ellipse(f.x, f.y - r * 0.4, r * 0.6, r * 1.25, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        for (let i = particles.length - 1; i >= 0; i--) {
            const q = particles[i];
            q.life += dt;
            if (q.life >= q.max) { particles.splice(i, 1); continue; }
            q.vy += 900 * dt;
            q.x += q.vx * dt;
            q.y += q.vy * dt;
            const a = 1 - q.life / q.max;
            ctx.strokeStyle = `rgba(${q.c},${a})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(q.x, q.y);
            ctx.lineTo(q.x - q.vx * 0.025, q.y - q.vy * 0.025);
            ctx.stroke();
        }
        ctx.restore();

        ctx.save();
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        for (let i = popups.length - 1; i >= 0; i--) {
            const q = popups[i];
            q.life += dt;
            const t = q.life / 0.7;
            if (t >= 1) { popups.splice(i, 1); continue; }
            const s = t < 0.15 ? 0.6 + (t / 0.15) * 0.5 : 1.1 - (t - 0.15) * 0.15;
            const fs = Math.round(Math.max(26, size * 0.38) * s);
            ctx.font = `${fs}px "New Rocker", Georgia, serif`;
            ctx.globalAlpha = t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1;
            const y = q.y - t * 50;
            ctx.lineWidth = 7;
            ctx.strokeStyle = '#232323';
            ctx.fillStyle = '#0b0b0c';
            ctx.fillText(q.text, q.x + 4, y + 5); // ombre dure
            ctx.strokeText(q.text, q.x, y);
            ctx.fillStyle = q.color;
            ctx.fillText(q.text, q.x, y);
        }
        ctx.restore();
    }

    /* ---------- Panne : obscurité, sortie de secours, chandelles ---------- */
    function drawBlackout() {
        const lvl = state.screen === 'play' ? state.lightLevel : 1;
        if (lvl >= 1) return;
        const dark = 1 - lvl;
        ctx.fillStyle = `rgba(1,1,3,${dark * 0.99})`;
        ctx.fillRect(0, 0, W, H);

        // Seul repère : un léger reflet sur la cible à chaque frappe (sans dire si c'était juste)
        if (state.dark && pressFlash > 0) {
            const { p } = targetGeom();
            const r = p.hw * 0.9;
            const g = ctx.createRadialGradient(L.cx, p.y - r * 0.4, 0, L.cx, p.y - r * 0.4, r);
            g.addColorStop(0, `rgba(255,245,220,${pressFlash * 0.22})`);
            g.addColorStop(1, 'rgba(255,245,220,0)');
            ctx.fillStyle = g;
            ctx.fillRect(L.cx - r, p.y - r * 1.4, r * 2, r * 2);
        }

        // Dans la foule, quelques spectateurs sortent… des chandelles
        for (let i = 0; i < crowd.length; i += 7) {
            const c = crowd[i];
            if (c.row) continue;
            const fx = c.x + c.r * 1.6, fy = H - c.h * 0.55;
            const fl = 0.8 + 0.2 * Math.sin(time * 23 + i) * Math.sin(time * 7 + i * 3);
            const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, 26 * fl);
            g.addColorStop(0, 'rgba(255,190,90,.55)');
            g.addColorStop(1, 'rgba(255,140,40,0)');
            ctx.fillStyle = g;
            ctx.fillRect(fx - 30, fy - 30, 60, 60);
            ctx.fillStyle = '#ffe9b0';
            ctx.beginPath();
            ctx.ellipse(fx, fy, 2.2, 4.5 * fl, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#efe6d2';
            ctx.fillRect(fx - 2.5, fy + 4, 5, 12);
        }
        ctx.restore();
    }

    /* ---------- Boucle ---------- */
    let last = performance.now();
    function frame(now) {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const running = !(state.screen === 'play' && state.paused) && state.screen !== 'results';
        if (running) {
            time += dt;
            if (state.screen === 'play') update(dt);
            state.scroll += (LANE_LEN / state.noteSpeed) * dt;
        }

        const target = state.screen === 'play'
            ? clamp(state.score / 2000, 0, 1) * 0.75 + Math.min(state.combo / 40, 1) * 0.25
            : 0.55;
        excitement += (target - excitement) * Math.min(1, dt * 2);
        // Aiguille : suit la jauge, avec un coup sec à chaque note et un tremblement dans le rouge
        const needleTarget = state.screen === 'play' || state.screen === 'results' ? state.rock : 0.5;
        needleV += (needleTarget - needleV) * Math.min(1, dt * 10);
        needleKick *= Math.exp(-dt * 9);
        const tremble = state.screen === 'play' && state.rock < 0.3 ? Math.sin(time * 55) * 0.012 * (1 - state.rock / 0.3) : 0;
        const shown = clamp(needleV + needleKick + tremble, -0.03, 1.03);
        needle.setAttribute('transform', `rotate(${(shown * 180 - 90).toFixed(1)} 100 104)`);

        const decay = running ? dt : 0;
        swing = Math.max(0, swing - decay * 7);
        pressFlash = Math.max(0, pressFlash - decay * 6);
        hitFlash = Math.max(0, hitFlash - decay * 4);
        propShake = Math.max(0, propShake - decay * 2.5);

        if (window.TH3D) {
            // Rendu 3D : la scène Three.js reçoit l'état du jeu
            if (cv.style.display !== 'none') cv.style.display = 'none';
            window.TH3D.frame(frameInfo(running ? dt : 0));
        } else {
            drawStage(dt);
            drawHighway();
            const tg = drawTarget();
            drawNotes();
            drawBeater(tg);
            drawFX(running ? dt : 0);
            ctx.drawImage(vigCanvas, 0, 0, W, H);
            drawBlackout();
        }

        requestAnimationFrame(frame);
    }

    // Ce que la scène 3D doit savoir à chaque image
    function frameInfo(dt) {
        const v = LANE_LEN / state.noteSpeed;
        const beats = [];
        const ms = state.midiSong;
        if (state.screen === 'play' && ms && ms.beats) {
            const songT = playTime();
            const from = songT - 0.3, to = songT + 900 / v + 0.2;
            for (let k = 0; k < ms.beats.length; k++) {
                const t = ms.beats[k];
                if (t < from) continue;
                if (t > to) break;
                beats.push({ d: (t - songT) * v, strong: k % 4 === 0 });
            }
        } else {
            const spacing = 120, off = state.scroll % spacing, base = Math.floor(state.scroll / spacing);
            for (let k = 0; k < 10; k++) beats.push({ d: k * spacing - off, strong: (base + k) % 4 === 0 });
        }
        return {
            dt, time, screen: state.screen,
            scroll: state.scroll,
            notes: state.notes.map((n) => ({ ref: n, d: HIT_POS - n.pos })),
            beats,
            hitWindow: HIT_WINDOW,
            dark: state.dark, lightLevel: state.lightLevel,
            pressFlash, hitFlash, excitement,
            rail: railColor().split(',').map(Number),
        };
    }

    /* ---------- Utilitaires ---------- */
    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function easeOut(t) { return 1 - (1 - t) * (1 - t); }
    function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
    function fmt(n) { return n.toLocaleString('fr-CA'); }
    function fmtMoney(n) { return n.toLocaleString('fr-CA') + ' $'; }

    function setCookie(name, value, days) {
        const date = new Date();
        date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
        document.cookie = `${name}=${value};expires=${date.toUTCString()};path=/`;
    }

    function getCookie(name) {
        const nameEQ = name + '=';
        for (let c of document.cookie.split(';')) {
            c = c.trim();
            if (c.indexOf(nameEQ) === 0) return c.substring(nameEQ.length);
        }
        return '';
    }

    // Outil de test : ouvrir la page avec ?debug pour inspecter l'état dans la console
    if (location.search.includes('debug')) window.__TH = { state, audio: () => actx };

    window.addEventListener('resize', resize);
    resize();
    setScreen('title');
    requestAnimationFrame(frame);
})();
