"use strict";

(() => {
  const canvas = document.querySelector("#game");
  const ctx = canvas.getContext("2d");
  const shell = document.querySelector(".game-shell");
  const $ = (selector) => document.querySelector(selector);
  const W = canvas.width;
  const H = canvas.height;
  const TAU = Math.PI * 2;
  const MOVE_SPEED = 300;
  const GROUND_ACCELERATION = 2200;
  const AIR_ACCELERATION = 1350;
  const GROUND_FRICTION = 2800;
  const JUMP_BUFFER_TIME = .12;
  const COYOTE_TIME = .12;
  const MAX_FALL_SPEED = 950;
  const LEVELS = [
    {
      name: "RHYTHM STARTER",
      bpm: 108,
      lives: 3,
      gap: 145,
      worldHeight: 2050,
      color: "#66f2df",
      danger: "#ff648e",
      positions: [.50, .73, .49, .25, .52, .78, .56, .28, .49, .75, .53, .29],
      checkpoints: [4, 8],
      switches: [],
      gates: []
    },
    {
      name: "TEMPO CHALLENGE",
      bpm: 132,
      lives: 2,
      gap: 135,
      worldHeight: 2050,
      color: "#ff648e",
      danger: "#ffb44f",
      positions: [.50, .76, .52, .24, .49, .75, .52, .25, .48, .74, .52, .27, .51, .76],
      checkpoints: [4, 8, 11],
      switches: [3, 7, 10],
      gates: [{ index: 5, switches: 1 }, { index: 9, switches: 2 }, { index: 12, switches: 3 }]
    }
  ];
  const screens = ["menu-screen", "instructions-screen", "pause-screen", "result-screen"].map((id) => $(`#${id}`));
  const held = new Set();
  const touchHeld = new Set();
  const particles = [];
  let selectedLevel = 0;
  let currentLevel = 0;
  let activeTempo = 0;
  let state = "menu";
  let gameTime = 0;
  let score = 0;
  let lives = 0;
  let combo = 0;
  let cameraY = 0;
  let beatNumber = -1;
  let lastBeatFlash = 0;
  let lastTime = performance.now();
  let platforms = [];
  let player = null;
  let checkpointIndex = 0;
  let maxReached = 0;
  let activeSwitches = new Set();
  let switchCount = 0;
  let shake = 0;
  let notice = "";
  let noticeUntil = 0;
  let goalPulse = 0;

  class SynthAudio {
    constructor() {
      this.context = null;
      this.master = null;
      this.enabled = true;
      this.volume = .35;
      this.nextBeatAt = 0;
      this.beat = 0;
      this.bpm = 108;
      this.timer = 0;
    }

    async unlock() {
      if (!this.context) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) throw new Error("Web Audio is not supported by this browser.");
        this.context = new AudioContextClass();
        this.master = this.context.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === "suspended") await this.context.resume();
      if (!this.timer) {
        this.nextBeatAt = this.context.currentTime + .05;
        this.timer = window.setInterval(() => this.schedule(), 25);
      }
    }

    setVolume(value) {
      this.volume = value;
      if (this.master) this.master.gain.setTargetAtTime(this.enabled ? value : 0, this.context.currentTime, .03);
    }

    setEnabled(value) {
      this.enabled = value;
      if (this.master) this.master.gain.setTargetAtTime(value ? this.volume : 0, this.context.currentTime, .03);
    }

    setTempo(bpm) {
      this.bpm = bpm;
    }

    resync(gameBeat, beatFraction) {
      if (!this.context) return;
      this.beat = gameBeat;
      const delay = Math.max(.05, (1 - beatFraction) * 60 / this.bpm);
      this.nextBeatAt = this.context.currentTime + delay;
    }

    schedule() {
      if (!this.context || this.context.state !== "running" || state !== "playing") return;
      const now = this.context.currentTime;
      const interval = 60 / this.bpm;
      while (this.nextBeatAt < now + .12) {
        this.playBeat(this.nextBeatAt, this.beat);
        this.nextBeatAt += interval;
        this.beat += 1;
      }
    }

    playBeat(at, beat) {
      if (!this.enabled || !this.master) return;
      const kick = this.context.createOscillator();
      const kickGain = this.context.createGain();
      kick.type = "sine";
      kick.frequency.setValueAtTime(beat % 4 === 0 ? 120 : 86, at);
      kick.frequency.exponentialRampToValueAtTime(42, at + .12);
      kickGain.gain.setValueAtTime(.0001, at);
      kickGain.gain.exponentialRampToValueAtTime(beat % 4 === 0 ? .28 : .13, at + .008);
      kickGain.gain.exponentialRampToValueAtTime(.0001, at + .17);
      kick.connect(kickGain).connect(this.master);
      kick.start(at);
      kick.stop(at + .18);

      if (beat % 2 === 1) {
        const note = this.context.createOscillator();
        const noteGain = this.context.createGain();
        note.type = "triangle";
        note.frequency.value = [110, 130.81, 146.83, 164.81][Math.floor(beat / 2) % 4];
        noteGain.gain.setValueAtTime(.0001, at);
        noteGain.gain.linearRampToValueAtTime(.065, at + .035);
        noteGain.gain.exponentialRampToValueAtTime(.0001, at + .29);
        note.connect(noteGain).connect(this.master);
        note.start(at);
        note.stop(at + .3);
      }
      if (beat % 4 === 0) {
        const chime = this.context.createOscillator();
        const chimeGain = this.context.createGain();
        chime.type = "sine";
        chime.frequency.value = 523.25;
        chimeGain.gain.setValueAtTime(.08, at);
        chimeGain.gain.exponentialRampToValueAtTime(.0001, at + .34);
        chime.connect(chimeGain).connect(this.master);
        chime.start(at);
        chime.stop(at + .35);
      }
    }

    effect(frequency, duration, type = "sine", volume = .12) {
      if (!this.enabled || !this.context || !this.master || this.context.state !== "running") return;
      const now = this.context.currentTime;
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, now);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(35, frequency * .72), now + duration);
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(volume, now + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
      oscillator.connect(gain).connect(this.master);
      oscillator.start(now);
      oscillator.stop(now + duration + .01);
    }
  }

  const audio = new SynthAudio();

  function setScreen(name) {
    for (const screen of screens) screen.hidden = screen.id !== name;
    $("#hud").hidden = name === "menu-screen" || name === "instructions-screen";
    $("#touch-controls").hidden = name !== "hud";
    if (name === "hud") {
      $("#hud").hidden = false;
      $("#touch-controls").hidden = false;
    }
  }

  function showMenu() {
    state = "menu";
    releaseJump();
    setScreen("menu-screen");
    held.clear();
    touchHeld.clear();
    audio.setEnabled(audio.enabled);
  }

  function updateSoundLabel() {
    $("#sound-state").textContent = audio.enabled ? "ON" : "OFF";
  }

  function setNotice(text, seconds = 1.7) {
    notice = text;
    noticeUntil = gameTime + seconds;
  }

  function makePlatforms(levelIndex) {
    const config = LEVELS[levelIndex];
    return config.positions.map((ratio, index) => ({
      index,
      baseX: ratio * W,
      y: 1800 - index * config.gap,
      width: index === 0 ? 190 : 126 - (levelIndex === 1 && index % 3 === 1 ? 14 : 0),
      height: 13,
      amplitude: index === 0 ? 0 : (levelIndex === 0 ? 28 + (index % 3) * 12 : 44 + (index % 4) * 13),
      phase: index * 1.71,
      x: ratio * W,
      previousX: ratio * W
    }));
  }

  async function beginLevel(levelIndex) {
    currentLevel = levelIndex;
    selectedLevel = levelIndex;
    const config = LEVELS[currentLevel];
    platforms = makePlatforms(currentLevel);
    gameTime = 0;
    score = 0;
    lives = config.lives;
    combo = 0;
    checkpointIndex = 0;
    maxReached = 0;
    activeSwitches = new Set();
    switchCount = 0;
    cameraY = Math.max(0, platforms[0].y - H * .59);
    particles.length = 0;
    beatNumber = -1;
    goalPulse = 0;
    state = "playing";
    activeTempo = 0;
    const start = platforms[0];
    player = {
      x: start.x, y: start.y - 34, width: 25, height: 34, vx: 0, vy: 0,
      grounded: true, platform: 0, facing: 1, jumpAge: 0, jumpBuffer: 0,
      coyoteTime: COYOTE_TIME, jumpHeld: false
    };
    setScreen("hud");
    updateHud();
    try {
      await audio.unlock();
      const tempo = getBpm();
      const beatPosition = gameTime * tempo / 60;
      audio.setTempo(tempo);
      audio.resync(Math.floor(beatPosition), beatPosition % 1);
      activeTempo = tempo;
      audio.setEnabled(audio.enabled);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "AUDIO UNAVAILABLE";
      setNotice(`AUDIO UNAVAILABLE · ${reason}`, 4);
    }
    lastTime = performance.now();
  }

  function getBpm() {
    if (currentLevel === 0) return LEVELS[0].bpm + (maxReached >= 7 ? 8 : 0);
    const ratio = maxReached / (platforms.length - 1);
    if (ratio < .28) return 132;
    if (ratio < .54) return 146;
    if (ratio < .79) return 160;
    return 168;
  }

  function beatPhase() {
    return (gameTime * getBpm() / 60) % 1;
  }

  function requestJump() {
    if (state !== "playing" || !player) return;
    player.jumpBuffer = JUMP_BUFFER_TIME;
    player.jumpHeld = true;
    performBufferedJump();
  }

  function releaseJump() {
    if (!player || !player.jumpHeld) return;
    player.jumpHeld = false;
    if (player.vy < 0 && player.jumpAge > .08) player.vy *= .95;
  }

  function performBufferedJump() {
    if (!player || player.jumpBuffer <= 0 || (!player.grounded && player.coyoteTime <= 0)) return false;
    const phase = beatPhase();
    const distance = Math.min(phase, 1 - phase);
    const perfect = distance < .115;
    player.vy = perfect ? -790 : -735;
    player.grounded = false;
    player.platform = -1;
    player.jumpAge = 0;
    player.jumpBuffer = 0;
    player.coyoteTime = 0;
    combo = perfect ? combo + 1 : 0;
    if (perfect) {
      score += 180 + Math.min(combo, 8) * 20;
      setNotice(combo > 1 ? `PERFECT ×${combo}` : "ON BEAT  +200");
      addBurst(player.x, player.y + player.height, LEVELS[currentLevel].color, 12);
      audio.effect(740, .16, "triangle", .11);
    } else {
      audio.effect(320, .11, "sine", .07);
    }
    updateHud();
    return true;
  }

  function tryInteract() {
    if (state !== "playing" || currentLevel !== 1 || !player?.grounded) return;
    const config = LEVELS[currentLevel];
    const platform = platforms[player.platform];
    if (!platform || !config.switches.includes(platform.index) || activeSwitches.has(platform.index)) return;
    activeSwitches.add(platform.index);
    switchCount = activeSwitches.size;
    score += 350;
    combo = 0;
    setNotice(`SWITCH ${String(switchCount).padStart(2, "0")} / 03 · RHYTHM SHIFT`);
    addBurst(platform.x, platform.y - 15, config.color, 24);
    audio.effect(620 + switchCount * 90, .28, "triangle", .17);
    updateHud();
  }

  function getMoveDirection() {
    const left = held.has("ArrowLeft") || held.has("a") || touchHeld.has("left");
    const right = held.has("ArrowRight") || held.has("d") || touchHeld.has("right");
    return Number(right) - Number(left);
  }

  function update(dt) {
    if (state !== "playing" || !player) return;
    gameTime += dt;
    goalPulse += dt;
    const bpm = getBpm();
    if (bpm !== activeTempo) {
      const beatPosition = gameTime * bpm / 60;
      audio.setTempo(bpm);
      audio.resync(Math.floor(beatPosition), beatPosition % 1);
      activeTempo = bpm;
    }
    const beat = Math.floor(gameTime * bpm / 60);
    if (beat !== beatNumber) {
      beatNumber = beat;
      lastBeatFlash = gameTime;
      $("#hud").classList.remove("beat");
      void $("#hud").offsetWidth;
      $("#hud").classList.add("beat");
    }

    const beatPosition = gameTime * bpm / 60 * TAU;
    for (const platform of platforms) {
      const config = LEVELS[currentLevel];
      const direction = currentLevel === 1 && switchCount % 2 ? -1 : 1;
      const speedScale = currentLevel === 1 ? 1 + Math.min(switchCount, 3) * .12 : 1;
      platform.previousX = platform.x;
      platform.x = platform.baseX + Math.sin(beatPosition * .5 + platform.phase) * platform.amplitude * speedScale * direction;
      platform.x = Math.max(platform.width / 2 + 12, Math.min(W - platform.width / 2 - 12, platform.x));
      if (config.gates.some((gate) => gate.index === platform.index && switchCount < gate.switches)) {
        platform.locked = true;
      } else {
        platform.locked = false;
      }
    }

    const oldX = player.x;
    const oldFoot = player.y + player.height;
    if (player.grounded && player.platform >= 0) {
      const platform = platforms[player.platform];
      if (platform) player.x += platform.x - platform.previousX;
    }
    if (player.grounded) player.coyoteTime = COYOTE_TIME;
    else player.coyoteTime = Math.max(0, player.coyoteTime - dt);
    player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
    performBufferedJump();

    const direction = getMoveDirection();
    if (direction) player.facing = direction;
    const horizontalTarget = direction * MOVE_SPEED;
    const horizontalAcceleration = direction
      ? (player.grounded ? GROUND_ACCELERATION : AIR_ACCELERATION)
      : (player.grounded ? GROUND_FRICTION : AIR_ACCELERATION * .5);
    const horizontalDelta = horizontalTarget - player.vx;
    player.vx += Math.sign(horizontalDelta) * Math.min(Math.abs(horizontalDelta), horizontalAcceleration * dt);
    player.x += player.vx * dt;
    player.x = Math.max(player.width / 2 + 8, Math.min(W - player.width / 2 - 8, player.x));
    player.jumpAge += dt;
    const gravity = player.vy < 0
      ? (player.jumpHeld ? 1150 : 1550)
      : 2050;
    player.vy = Math.min(MAX_FALL_SPEED, player.vy + gravity * dt);
    player.y += player.vy * dt;
    player.grounded = false;

    if (player.vy > 0) {
      const foot = player.y + player.height;
      const fallDistance = foot - oldFoot;
      for (const platform of platforms) {
        if (platform.locked) continue;
        const crossing = oldFoot <= platform.y && foot >= platform.y;
        if (!crossing || fallDistance <= 0) continue;
        const landingTime = (platform.y - oldFoot) / fallDistance;
        const playerXAtLanding = oldX + (player.x - oldX) * landingTime;
        const platformXAtLanding = platform.previousX + (platform.x - platform.previousX) * landingTime;
        const overlaps = playerXAtLanding + player.width / 2 > platformXAtLanding - platform.width / 2 &&
          playerXAtLanding - player.width / 2 < platformXAtLanding + platform.width / 2;
        if (overlaps) {
          player.y = platform.y - player.height;
          player.vy = 0;
          player.grounded = true;
          player.platform = platform.index;
          if (platform.index > maxReached) {
            maxReached = platform.index;
            score += 65 + Math.min(combo, 5) * 10;
            addBurst(player.x, platform.y, LEVELS[currentLevel].color, 8);
          }
          if (LEVELS[currentLevel].checkpoints.includes(platform.index) && platform.index > checkpointIndex) {
            checkpointIndex = platform.index;
            setNotice(`CHECKPOINT ${String(checkpointIndex).padStart(2, "0")} · SAVED`);
          }
          audio.effect(210, .09, "triangle", .06);
          break;
        }
      }
    }
    if (player.grounded) {
      player.coyoteTime = COYOTE_TIME;
      performBufferedJump();
    }

    const nearSwitch = currentLevel === 1 && player.grounded &&
      LEVELS[1].switches.includes(player.platform) && !activeSwitches.has(player.platform);
    $("#interact-button").hidden = !nearSwitch;
    if (player.y > LEVELS[currentLevel].worldHeight + 70) loseLife();

    const targetCamera = Math.max(0, Math.min(LEVELS[currentLevel].worldHeight - H, player.y - H * .57));
    cameraY += (targetCamera - cameraY) * Math.min(1, dt * 5);
    updateParticles(dt);
    if (player.platform === platforms.length - 1 && player.grounded) {
      if (currentLevel === 0 || switchCount === LEVELS[1].switches.length) {
        finishLevel(true);
      }
    }
    updateHud();
  }

  function loseLife() {
    lives -= 1;
    combo = 0;
    shake = .25;
    addBurst(player.x, player.y + player.height, LEVELS[currentLevel].danger, 18);
    audio.effect(120, .32, "sawtooth", .16);
    if (lives <= 0) {
      finishLevel(false);
      return;
    }
    const safe = platforms[checkpointIndex];
    player.x = safe.x;
    player.y = safe.y - player.height - 2;
    player.vx = 0;
    player.vy = 0;
    player.grounded = true;
    player.platform = checkpointIndex;
    player.jumpHeld = false;
    player.jumpBuffer = 0;
    player.coyoteTime = COYOTE_TIME;
    cameraY = Math.max(0, Math.min(LEVELS[currentLevel].worldHeight - H, player.y - H * .57));
    setNotice(`FALL! ${lives} ${lives === 1 ? "LIFE" : "LIVES"} LEFT`);
  }

  function finishLevel(won) {
    state = won ? "victory" : "gameover";
    releaseJump();
    held.clear();
    touchHeld.clear();
    audio.setEnabled(audio.enabled);
    const screen = $("#result-screen");
    $("#result-eyebrow").textContent = won ? (currentLevel === 1 ? "TOWER MASTERED" : "LEVEL COMPLETE") : "CLIMB ENDED";
    $("#result-title").innerHTML = won
      ? (currentLevel === 1 ? "TOWER<br>MASTERED<span class=\"period\">.</span>" : "CLIMB COMPLETE<span class=\"period\">.</span>")
      : "OUT OF LIVES<span class=\"period\">.</span>";
    $("#result-note").textContent = won
      ? (currentLevel === 1 ? "Every beat, every switch. You made it to the top." : "Nice rhythm. The Tempo Challenge is waiting.")
      : "The tower keeps its secrets. Take a breath and climb again.";
    $("#result-score").textContent = String(score).padStart(6, "0");
    $("#result-time").textContent = formatTime(gameTime);
    const next = $("#result-primary");
    next.textContent = won && currentLevel === 0 ? "NEXT ASCENT   ↗" : won ? "BACK TO MENU   ↗" : "TRY AGAIN   ↗";
    next.dataset.action = won && currentLevel === 1 ? "menu" : won ? "next" : "restart";
    setScreen("result-screen");
    screen.hidden = false;
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  }

  function updateHud() {
    $("#level-label").textContent = `LEVEL 0${currentLevel + 1}`;
    $("#bpm-label").textContent = String(getBpm());
    $("#timer-label").textContent = formatTime(gameTime);
    $("#score-label").textContent = String(score).padStart(6, "0");
    $("#lives-label").textContent = `${"♥ ".repeat(Math.max(0, lives)).trim()}${"♡ ".repeat(Math.max(0, LEVELS[currentLevel].lives - lives)).trim()}`.trim();
    const progress = platforms.length ? Math.min(100, Math.round(maxReached / (platforms.length - 1) * 100)) : 0;
    $("#progress-fill").style.width = `${progress}%`;
    const status = notice && gameTime < noticeUntil
      ? notice
      : currentLevel === 1 && player?.grounded && LEVELS[1].switches.includes(player.platform) && !activeSwitches.has(player.platform)
        ? "E / ACT  ·  ACTIVATE SWITCH"
        : currentLevel === 1 && switchCount < 3
          ? `SWITCHES ${switchCount}/3  ·  UNLOCK THE GATES`
          : "LAND ON THE BEAT  ·  CLIMB HIGHER";
    $("#status-label").textContent = status;
    $("#interact-button").textContent = "ACT";
  }

  function addBurst(x, y, color, amount) {
    for (let i = 0; i < amount; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 35 + Math.random() * 170;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45,
        life: .35 + Math.random() * .55, maxLife: .9, size: 2 + Math.random() * 3, color
      });
    }
  }

  function updateParticles(dt) {
    for (let index = particles.length - 1; index >= 0; index -= 1) {
      const particle = particles[index];
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 150 * dt;
      if (particle.life <= 0) particles.splice(index, 1);
    }
    shake = Math.max(0, shake - dt);
  }

  function drawBackground() {
    const config = LEVELS[currentLevel];
    const warm = currentLevel === 1;
    const gradient = ctx.createLinearGradient(0, 0, 0, H);
    gradient.addColorStop(0, warm ? "#1c1024" : "#10172b");
    gradient.addColorStop(.56, warm ? "#111326" : "#0c1326");
    gradient.addColorStop(1, "#080b17");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W * .51, H * .48, 20, W * .51, H * .48, W * .7);
    glow.addColorStop(0, warm ? "rgba(191,54,113,.14)" : "rgba(51,157,179,.13)");
    glow.addColorStop(1, "rgba(10,12,26,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(0, -cameraY * .16 % 100);
    ctx.strokeStyle = warm ? "rgba(255,116,154,.055)" : "rgba(111,158,227,.055)";
    ctx.lineWidth = 1;
    for (let x = 18; x < W; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H + 100); ctx.stroke();
    }
    for (let y = 0; y < H + 100; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.restore();

    const drift = gameTime * 8;
    for (let i = 0; i < 50; i += 1) {
      const x = (i * 193.7 + 29) % W;
      const y = ((i * 127.3 + drift * (i % 2 ? 1 : -.55)) % H + H) % H;
      ctx.globalAlpha = .14 + (i % 4) * .07;
      ctx.fillStyle = i % 7 === 0 ? config.color : "#d8e5ff";
      ctx.fillRect(x, y, i % 6 === 0 ? 2 : 1, i % 6 === 0 ? 2 : 1);
    }
    ctx.globalAlpha = 1;

    const towerTop = 0 - cameraY * .84;
    ctx.fillStyle = warm ? "rgba(39,22,48,.58)" : "rgba(18,35,57,.64)";
    ctx.beginPath();
    ctx.moveTo(64, H);
    ctx.lineTo(145, towerTop - 80);
    ctx.lineTo(285, towerTop - 80);
    ctx.lineTo(367, H);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(W - 64, H);
    ctx.lineTo(W - 145, towerTop - 80);
    ctx.lineTo(W - 285, towerTop - 80);
    ctx.lineTo(W - 367, H);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = warm ? "rgba(255,116,154,.16)" : "rgba(102,242,223,.16)";
    ctx.beginPath(); ctx.moveTo(145, towerTop); ctx.lineTo(64, H); ctx.moveTo(W - 145, towerTop); ctx.lineTo(W - 64, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(285, towerTop); ctx.lineTo(367, H); ctx.moveTo(W - 285, towerTop); ctx.lineTo(W - 367, H); ctx.stroke();

    for (let i = 0; i < 12; i += 1) {
      const y = ((i * 143 - cameraY * .48) % (H + 120) + H + 120) % (H + 120);
      const w = 22 + (i % 3) * 8;
      ctx.fillStyle = i % 3 === 0 ? "rgba(255,100,142,.15)" : warm ? "rgba(249,145,107,.12)" : "rgba(102,242,223,.1)";
      ctx.fillRect(i % 2 ? 115 : W - 155, y, w, 5);
      ctx.fillRect(i % 2 ? W - 155 : 115, y + 26, w, 5);
    }
  }

  function drawPlatform(platform) {
    const config = LEVELS[currentLevel];
    const y = platform.y - cameraY;
    if (y < -40 || y > H + 40) return;
    const isCheckpoint = config.checkpoints.includes(platform.index);
    const isSwitch = config.switches.includes(platform.index);
    const isGoal = platform.index === platforms.length - 1;
    const color = isSwitch && activeSwitches.has(platform.index) ? "#ffe18a" : isGoal ? "#f4f6ff" : isCheckpoint ? "#a3ffad" : config.color;
    const half = platform.width / 2;

    ctx.save();
    ctx.shadowBlur = isGoal ? 26 : 15;
    ctx.shadowColor = platform.locked ? config.danger : color;
    ctx.fillStyle = platform.locked ? "rgba(255,93,123,.3)" : color;
    ctx.beginPath();
    ctx.roundRect(platform.x - half, y, platform.width, platform.height, 5);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,.76)";
    ctx.fillRect(platform.x - half + 10, y + 2, platform.width - 20, 2);

    if (platform.locked) {
      ctx.strokeStyle = config.danger;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(platform.x - 8, y - 12); ctx.lineTo(platform.x + 8, y - 12); ctx.stroke();
      ctx.beginPath(); ctx.arc(platform.x, y - 14, 8, Math.PI, 0); ctx.stroke();
    } else if (isCheckpoint) {
      ctx.fillStyle = "#a3ffad";
      ctx.font = "9px monospace";
      ctx.textAlign = "center";
      ctx.fillText("CHECKPOINT", platform.x, y - 11);
      ctx.beginPath(); ctx.moveTo(platform.x, y - 7); ctx.lineTo(platform.x, y); ctx.strokeStyle = "#a3ffad"; ctx.stroke();
    }
    if (isSwitch) {
      const active = activeSwitches.has(platform.index);
      const bob = Math.sin(gameTime * 4 + platform.index) * 3;
      ctx.strokeStyle = active ? "#ffe18a" : "#ff648e";
      ctx.lineWidth = 1.5;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = active ? 16 : 11;
      ctx.beginPath(); ctx.arc(platform.x, y - 31 + bob, 8, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(platform.x, y - 22 + bob); ctx.lineTo(platform.x, y - 5); ctx.stroke();
      ctx.fillStyle = active ? "#ffe18a" : "#ff648e";
      ctx.beginPath(); ctx.arc(platform.x, y - 31 + bob, 3, 0, TAU); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = active ? "#ffe18a" : "#ffacbf";
      ctx.font = "8px monospace"; ctx.textAlign = "center";
      ctx.fillText(active ? "SYNCED" : "SWITCH · E", platform.x, y - 45 + bob);
    }
    if (isGoal) {
      const pulse = 1 + Math.sin(goalPulse * 3) * .12;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(platform.x, y - 3); ctx.lineTo(platform.x, y - 52 * pulse); ctx.stroke();
      ctx.beginPath(); ctx.arc(platform.x, y - 56 * pulse, 10 * pulse, 0, TAU); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.font = "bold 10px monospace"; ctx.textAlign = "center";
      ctx.fillText("SUMMIT", platform.x, y - 72 * pulse);
      if (currentLevel === 1 && switchCount < 3) {
        ctx.fillStyle = config.danger; ctx.font = "8px monospace";
        ctx.fillText(`SWITCHES ${switchCount}/3`, platform.x, y - 87);
      }
    }
    ctx.restore();
  }

  function drawPlayer() {
    if (!player) return;
    const x = player.x;
    const y = player.y - cameraY;
    const lean = player.grounded ? getMoveDirection() * 2 : player.facing * Math.min(5, Math.abs(player.vy) * .008);
    const stride = player.grounded && getMoveDirection() ? Math.sin(gameTime * 17) * 4 : 0;
    const color = LEVELS[currentLevel].color;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(lean * .012);
    ctx.shadowColor = color;
    ctx.shadowBlur = 17;
    ctx.fillStyle = "rgba(102,242,223,.15)";
    ctx.beginPath(); ctx.ellipse(0, player.height / 2 + 5, 21, 24, 0, 0, TAU); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#f0f3ff";
    ctx.beginPath(); ctx.roundRect(-9, 9, 18, 20, 5); ctx.fill();
    ctx.fillStyle = "#d7e2f5";
    ctx.beginPath(); ctx.roundRect(-7, 0, 14, 13, 5); ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(player.facing > 0 ? 1 : -5, 6, 7, 2);
    ctx.strokeStyle = "#eaf0ff"; ctx.lineWidth = 4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-5, 28); ctx.lineTo(-7 - stride, 33); ctx.moveTo(5, 28); ctx.lineTo(7 + stride, 33); ctx.stroke();
    ctx.restore();
  }

  function drawParticles() {
    for (const particle of particles) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      ctx.fillStyle = particle.color;
      ctx.shadowColor = particle.color;
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y - cameraY, particle.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  function drawBeatEffect() {
    const phase = beatPhase();
    const strength = 1 - phase;
    const color = LEVELS[currentLevel].color;
    ctx.save();
    ctx.globalAlpha = .05 + strength * .07;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    const inset = 12 + strength * 2;
    ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
    ctx.restore();
  }

  function draw() {
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - .5) * shake * 18, (Math.random() - .5) * shake * 18);
    if (state === "menu" || state === "instructions") {
      currentLevel = selectedLevel;
      cameraY = 0;
      gameTime += Math.min(.04, (performance.now() - lastTime) / 1000);
      drawBackground();
      drawAmbientTower();
    } else {
      drawBackground();
      if (state !== "menu") {
        for (const platform of platforms) drawPlatform(platform);
        drawParticles();
        drawPlayer();
        drawBeatEffect();
      }
    }
    ctx.restore();
  }

  function drawAmbientTower() {
    const center = W * .68;
    ctx.save();
    ctx.globalAlpha = .18;
    ctx.strokeStyle = LEVELS[selectedLevel].color;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(center - 70, H); ctx.lineTo(center - 32, 80); ctx.lineTo(center + 32, 80); ctx.lineTo(center + 70, H); ctx.stroke();
    for (let i = 0; i < 8; i += 1) {
      const y = 120 + i * 64;
      ctx.fillStyle = i % 2 ? "#ff648e" : LEVELS[selectedLevel].color;
      ctx.fillRect(center - 5, y, 10, 17);
    }
    ctx.restore();
  }

  function frame(now) {
    const dt = Math.max(0, Math.min(.034, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  function pause() {
    if (state !== "playing") return;
    state = "paused";
    releaseJump();
    held.clear(); touchHeld.clear();
    setScreen("pause-screen");
  }

  function resume() {
    if (state !== "paused") return;
    state = "playing";
    audio.resync(Math.floor(gameTime * getBpm() / 60), beatPhase());
    setScreen("hud");
    lastTime = performance.now();
  }

  function handleAction(action, target) {
    if (action === "start") beginLevel(Number(target.dataset.level || selectedLevel));
    if (action === "select-level") {
      selectedLevel = Number(target.dataset.level);
      document.querySelectorAll(".level-card").forEach((card) => card.classList.toggle("selected", card === target));
      document.querySelector('[data-action="start"]').dataset.level = String(selectedLevel);
    }
    if (action === "instructions") {
      state = "instructions";
      screens.forEach((screen) => { screen.hidden = screen.id !== "instructions-screen"; });
      $("#hud").hidden = true;
    }
    if (action === "sound") {
      audio.setEnabled(!audio.enabled);
      updateSoundLabel();
      if (audio.enabled) audio.unlock().catch((error) => {
        const reason = error instanceof Error ? error.message : "AUDIO UNAVAILABLE";
        setNotice(`AUDIO UNAVAILABLE · ${reason}`);
      });
    }
    if (action === "menu") showMenu();
    if (action === "pause") pause();
    if (action === "resume") resume();
    if (action === "restart") beginLevel(currentLevel);
    if (action === "next") beginLevel(Math.min(1, currentLevel + 1));
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (target) handleAction(target.dataset.action, target);
  });

  $("#volume").addEventListener("input", (event) => {
    const amount = Number(event.target.value);
    audio.setVolume(amount / 100);
    $("#volume-value").value = `${amount}%`;
    $("#volume-value").textContent = `${amount}%`;
  });

  document.addEventListener("keydown", (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (["ArrowLeft", "ArrowRight", " ", "ArrowUp"].includes(key)) event.preventDefault();
    if (key === "Escape") {
      if (state === "playing") pause();
      else if (state === "paused") resume();
      return;
    }
    if ([" ", "ArrowUp", "w"].includes(key)) {
      if (!event.repeat) requestJump();
      return;
    }
    if (key === "e" || key === "Enter") {
      if (!event.repeat && state === "playing") tryInteract();
      return;
    }
    held.add(key);
  });
  document.addEventListener("keyup", (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if ([" ", "ArrowUp", "w"].includes(key)) releaseJump();
    held.delete(key);
  });
  window.addEventListener("blur", () => {
    held.clear(); touchHeld.clear();
    releaseJump();
    if (state === "playing") pause();
  });

  document.querySelectorAll("[data-control]").forEach((button) => {
    const control = button.dataset.control;
    const release = (event) => {
      event.preventDefault();
      touchHeld.delete(control);
      if (control === "jump") releaseJump();
      if (control === "jump" || control === "interact") button.classList.remove("pressed");
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      if (control === "left" || control === "right") touchHeld.add(control);
      if (control === "jump") requestJump();
      if (control === "interact") tryInteract();
      button.classList.add("pressed");
    });
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });

  function resizeCanvas() {
    const rect = shell.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
  updateSoundLabel();
  setScreen("menu-screen");
  $("#hud").hidden = true;
  requestAnimationFrame(frame);
})();
