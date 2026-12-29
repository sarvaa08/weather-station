(() => {
  "use strict";

  const LOGICAL_WIDTH = 960;
  const LOGICAL_HEIGHT = 540;
  const MAX_DT = 0.05;

  const canvas = document.getElementById("gameCanvas");
  const canvasStage = document.getElementById("canvasStage");
  const telemetrySummaryEl = document.getElementById("telemetrySummary");
  const resolutionReadoutEl = document.getElementById("resolutionReadout");

  // HUD bar elements
  const hudLevelEl = document.getElementById("hudLevel");
  const hudScoreEl = document.getElementById("hudScore");
  const hudTimerEl = document.getElementById("hudTimer");
  const restartBtn = document.getElementById("restartBtn");

  // State overlay containers & action buttons
  const menuOverlayEl = document.getElementById("menuOverlay");
  const winOverlayEl = document.getElementById("winOverlay");
  const loseOverlayEl = document.getElementById("loseOverlay");
  const winScoreEl = document.getElementById("winScore");
  const loseScoreEl = document.getElementById("loseScore");
  const startBtn = document.getElementById("startBtn");
  const winReplayBtn = document.getElementById("winReplayBtn");
  const loseRestartBtn = document.getElementById("loseRestartBtn");

  if (!canvas || !canvasStage) {
    throw new Error("Required canvas elements were not found in the DOM.");
  }

  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    throw new Error("Unable to initialize 2D rendering context.");
  }

  const viewport = {
    displayWidth: LOGICAL_WIDTH,
    displayHeight: LOGICAL_HEIGHT,
    dpr: 1,
    backingWidth: LOGICAL_WIDTH,
    backingHeight: LOGICAL_HEIGHT,
  };

  // Centralized game state enum
  const GameStates = Object.freeze({
    MENU: "MENU",
    LEVEL_1: "LEVEL_1",
    LEVEL_2: "LEVEL_2",
    WIN: "WIN",
    LOSE: "LOSE",
  });

  const DEFAULT_ATTEMPTS = 3;
  const LEVEL_2_COUNTDOWN_SECONDS = 60;

  // Baseline level definitions used by resetLevel() to populate targetWeather cleanly
  const LEVEL_CONFIGS = Object.freeze({
    1: {
      level: 1,
      state: GameStates.LEVEL_1,
      timeLimit: null, // Training mode (untimed)
      targetWeather: Object.freeze({
        condition: "CLEAR",
        label: "Coastal Breeze",
        windSpeed: 12.4,
        windDirectionDeg: 90,
        pressureHpa: 1016,
        humidityPct: 58,
      }),
    },
    2: {
      level: 2,
      state: GameStates.LEVEL_2,
      timeLimit: LEVEL_2_COUNTDOWN_SECONDS,
      targetWeather: Object.freeze({
        condition: "SQUALL",
        label: "Approaching Squall",
        windSpeed: 28.0,
        windDirectionDeg: 225,
        pressureHpa: 998,
        humidityPct: 84,
      }),
    },
  });

  function createTargetWeather(levelNumber) {
    const config = LEVEL_CONFIGS[levelNumber] || LEVEL_CONFIGS[1];
    return { ...config.targetWeather };
  }

  function createLevelEntities(levelNumber) {
    const windMultiplier = levelNumber === 2 ? 1.65 : 1;
    return {
      stars: createStars(42),
      windStreaks: createWindStreaks(levelNumber === 2 ? 24 : 18, windMultiplier),
      sensors: [],
      particles: [],
    };
  }

  // Centralized game state & global simulation data
  const gameState = {
    status: GameStates.MENU,
    score: 0,
    timer: 0,
    currentLevel: 1,
    attemptsLeft: DEFAULT_ATTEMPTS,
    targetWeather: createTargetWeather(1),
    deployedSensor: null,

    // Runtime & rendering metrics
    elapsed: 0,
    dt: 0,
    rawDt: 0,
    fps: 60,
    fpsSmooth: 60,
    frameCount: 0,
    uiSyncTimer: 0,

    // Ambient atmosphere state
    windSpeed: 12.4, // knots (baseline ambient breeze)
    windAngle: 0,
    anemometerPhase: 0,
    radarPhase: 0,

    // All dynamic/drawable world entities
    entities: createLevelEntities(1),
  };

  let listenersBound = false;
  let resizeObserver = null;

  function createStars(count) {
    const stars = [];
    for (let i = 0; i < count; i += 1) {
      // Deterministic pseudo-random scatter for clean visual repeatability
      const seed = Math.sin(i * 12.9898) * 43758.5453;
      const fracA = seed - Math.floor(seed);
      const seedB = Math.sin((i + 17) * 78.233) * 24634.6345;
      const fracB = seedB - Math.floor(seedB);
      stars.push({
        x: fracA * LOGICAL_WIDTH,
        y: fracB * (LOGICAL_HEIGHT * 0.62),
        radius: 0.7 + (i % 3) * 0.45,
        phase: fracA * Math.PI * 2,
      });
    }
    return stars;
  }

  function createWindStreaks(count, speedMultiplier = 1) {
    const streaks = [];
    for (let i = 0; i < count; i += 1) {
      streaks.push({
        x: (i / count) * LOGICAL_WIDTH,
        y: 90 + ((i * 53) % 300),
        length: 28 + (i % 4) * 18,
        speed: (48 + (i % 5) * 18) * speedMultiplier,
        alpha: 0.08 + (i % 3) * 0.05,
      });
    }
    return streaks;
  }

  /**
   * Resets all level-scoped state and entities cleanly without duplicating event listeners.
   */
  function resetLevel(levelNumber = 1) {
    const normalizedLevel = LEVEL_CONFIGS[levelNumber] ? levelNumber : 1;
    const config = LEVEL_CONFIGS[normalizedLevel];

    gameState.currentLevel = normalizedLevel;
    gameState.status = config.state;
    if (normalizedLevel === 1) {
      gameState.score = 0;
    }
    gameState.timer = config.timeLimit !== null ? config.timeLimit : 0;
    gameState.attemptsLeft = DEFAULT_ATTEMPTS;
    gameState.targetWeather = createTargetWeather(normalizedLevel);
    gameState.deployedSensor = null;

    // Reset weather instrument kinematics and transient entity collections
    gameState.windSpeed = gameState.targetWeather.windSpeed;
    gameState.windAngle = 0;
    gameState.anemometerPhase = 0;
    gameState.radarPhase = 0;
    gameState.entities = createLevelEntities(normalizedLevel);

    updateDomReadout();
  }

  function resizeCanvas() {
    const rect = canvasStage.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    const backingWidth = Math.max(1, Math.round(cssWidth * dpr));
    const backingHeight = Math.max(1, Math.round(cssHeight * dpr));

    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }

    viewport.displayWidth = cssWidth;
    viewport.displayHeight = cssHeight;
    viewport.dpr = dpr;
    viewport.backingWidth = backingWidth;
    viewport.backingHeight = backingHeight;

    // Map backing pixels cleanly onto the 960x540 logical coordinate space
    const scaleX = backingWidth / LOGICAL_WIDTH;
    const scaleY = backingHeight / LOGICAL_HEIGHT;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    updateDomReadout();
  }

  function setOverlayVisibility(overlayEl, visible) {
    if (!overlayEl) {
      return;
    }
    overlayEl.classList.toggle("is-visible", visible);
    overlayEl.setAttribute("aria-hidden", visible ? "false" : "true");
  }

  function syncOverlays() {
    setOverlayVisibility(menuOverlayEl, gameState.status === GameStates.MENU);
    setOverlayVisibility(winOverlayEl, gameState.status === GameStates.WIN);
    setOverlayVisibility(loseOverlayEl, gameState.status === GameStates.LOSE);

    if (winScoreEl) {
      winScoreEl.textContent = String(gameState.score);
    }
    if (loseScoreEl) {
      loseScoreEl.textContent = String(gameState.score);
    }
  }

  function updateDomReadout() {
    if (resolutionReadoutEl) {
      resolutionReadoutEl.textContent =
        `Scale: ${viewport.dpr.toFixed(2)}× DPR · Buffer: ${viewport.backingWidth}×${viewport.backingHeight}`;
    }
    if (telemetrySummaryEl) {
      telemetrySummaryEl.textContent =
        `${gameState.status} · LVL ${gameState.currentLevel} · ${Math.round(gameState.fpsSmooth)} FPS`;
    }
    if (hudLevelEl) {
      hudLevelEl.textContent = String(gameState.currentLevel);
    }
    if (hudScoreEl) {
      hudScoreEl.textContent = String(gameState.score);
    }
    if (hudTimerEl) {
      const isTraining = gameState.currentLevel === 1;
      if (isTraining) {
        hudTimerEl.textContent = "Training";
        hudTimerEl.classList.add("is-training");
        hudTimerEl.classList.remove("is-urgent");
      } else {
        const secondsLeft = Math.max(0, Math.ceil(gameState.timer));
        hudTimerEl.textContent = `${secondsLeft}s`;
        hudTimerEl.classList.remove("is-training");
        hudTimerEl.classList.toggle(
          "is-urgent",
          gameState.status === GameStates.LEVEL_2 && gameState.timer <= 10
        );
      }
    }

    syncOverlays();
  }

  function update(dt) {
    gameState.elapsed += dt;
    gameState.dt = dt;
    gameState.frameCount += 1;

    // Advance level timer only during active play states
    if (gameState.status === GameStates.LEVEL_1) {
      // Training mode tracks elapsed session time without failing
      gameState.timer += dt;
    } else if (gameState.status === GameStates.LEVEL_2) {
      gameState.timer = Math.max(0, gameState.timer - dt);
      if (gameState.timer <= 0) {
        gameState.status = GameStates.LOSE;
        updateDomReadout();
      }
    }

    // Smooth ambient breeze oscillation around current target weather wind speed
    const baseWind = gameState.targetWeather ? gameState.targetWeather.windSpeed : 12.4;
    gameState.windSpeed =
      baseWind + Math.sin(gameState.elapsed * 0.55) * 3.1 + Math.sin(gameState.elapsed * 1.4) * 0.9;
    gameState.windAngle = Math.sin(gameState.elapsed * 0.4) * 0.22;
    gameState.anemometerPhase += dt * (1.8 + gameState.windSpeed * 0.26);
    gameState.radarPhase = (gameState.radarPhase + dt * 0.65) % 1;

    // Advance drifting wind streaks
    const { windStreaks } = gameState.entities;
    for (let i = 0; i < windStreaks.length; i += 1) {
      const streak = windStreaks[i];
      streak.x += (streak.speed + gameState.windSpeed * 3.5) * dt;
      if (streak.x - streak.length > LOGICAL_WIDTH) {
        streak.x = -streak.length;
      }
    }

    // Throttle DOM text updates to keep the loop clean
    gameState.uiSyncTimer += dt;
    if (gameState.uiSyncTimer >= 0.2) {
      gameState.uiSyncTimer = 0;
      updateDomReadout();
    }
  }

  function drawSkyAndGrid() {
    const sky = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    sky.addColorStop(0, "#050d1d");
    sky.addColorStop(0.55, "#0a1c38");
    sky.addColorStop(0.8, "#102d54");
    sky.addColorStop(1, "#081426");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Subtle atmospheric horizon glow
    const horizonGlow = ctx.createRadialGradient(
      LOGICAL_WIDTH * 0.5,
      405,
      20,
      LOGICAL_WIDTH * 0.5,
      405,
      420
    );
    horizonGlow.addColorStop(0, "rgba(76, 201, 240, 0.16)");
    horizonGlow.addColorStop(0.55, "rgba(59, 130, 246, 0.06)");
    horizonGlow.addColorStop(1, "rgba(59, 130, 246, 0)");
    ctx.fillStyle = horizonGlow;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Subtle calibrated logical coordinate grid (40px intervals)
    ctx.save();
    ctx.strokeStyle = "rgba(114, 169, 240, 0.055)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 40; x < LOGICAL_WIDTH; x += 40) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, LOGICAL_HEIGHT);
    }
    for (let y = 40; y < LOGICAL_HEIGHT; y += 40) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(LOGICAL_WIDTH, y + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawStars() {
    ctx.save();
    const { stars } = gameState.entities;
    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      const twinkle = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(gameState.elapsed * 1.3 + star.phase));
      ctx.fillStyle = `rgba(210, 232, 255, ${twinkle.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawWindStreaks() {
    ctx.save();
    ctx.lineCap = "round";
    const { windStreaks } = gameState.entities;
    for (let i = 0; i < windStreaks.length; i += 1) {
      const streak = windStreaks[i];
      const grad = ctx.createLinearGradient(
        streak.x - streak.length,
        streak.y,
        streak.x,
        streak.y
      );
      grad.addColorStop(0, "rgba(120, 210, 255, 0)");
      grad.addColorStop(1, `rgba(120, 210, 255, ${streak.alpha})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(streak.x - streak.length, streak.y);
      ctx.lineTo(streak.x, streak.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTerrainAndStation() {
    const horizonY = 412;

    // Distant ridge silhouette
    ctx.fillStyle = "#09182e";
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(130, 386);
    ctx.lineTo(255, 400);
    ctx.lineTo(395, 374);
    ctx.lineTo(540, 396);
    ctx.lineTo(680, 378);
    ctx.lineTo(820, 395);
    ctx.lineTo(LOGICAL_WIDTH, 382);
    ctx.lineTo(LOGICAL_WIDTH, LOGICAL_HEIGHT);
    ctx.lineTo(0, LOGICAL_HEIGHT);
    ctx.closePath();
    ctx.fill();

    // Foreground ground plane
    const ground = ctx.createLinearGradient(0, horizonY, 0, LOGICAL_HEIGHT);
    ground.addColorStop(0, "#0c203c");
    ground.addColorStop(1, "#060f1e");
    ctx.fillStyle = ground;
    ctx.fillRect(0, horizonY, LOGICAL_WIDTH, LOGICAL_HEIGHT - horizonY);

    ctx.strokeStyle = "rgba(76, 201, 240, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 0.5);
    ctx.lineTo(LOGICAL_WIDTH, horizonY + 0.5);
    ctx.stroke();

    // Central weather station mast
    const cx = LOGICAL_WIDTH * 0.5;
    const baseY = horizonY;

    // Expanding sensor radar pulse
    const pulseRadius = 26 + gameState.radarPhase * 150;
    const pulseAlpha = (1 - gameState.radarPhase) * 0.34;
    ctx.save();
    ctx.strokeStyle = `rgba(76, 201, 240, ${pulseAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, baseY - 122, pulseRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Base platform
    ctx.fillStyle = "#142c4f";
    ctx.strokeStyle = "rgba(130, 185, 245, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - 56, baseY - 16, 112, 16, [4, 4, 0, 0]);
    ctx.fill();
    ctx.stroke();

    // Instrument housing box
    ctx.fillStyle = "#193660";
    ctx.beginPath();
    ctx.roundRect(cx - 26, baseY - 58, 52, 42, 4);
    ctx.fill();
    ctx.stroke();

    // Glowing indicator slit on housing
    ctx.fillStyle = "rgba(76, 201, 240, 0.8)";
    ctx.fillRect(cx - 12, baseY - 42, 24, 3);

    // Lattice mast pole
    ctx.strokeStyle = "#8ab4e6";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - 8, baseY - 58);
    ctx.lineTo(cx, baseY - 140);
    ctx.lineTo(cx + 8, baseY - 58);
    ctx.moveTo(cx - 32, baseY - 108);
    ctx.lineTo(cx + 32, baseY - 108);
    ctx.stroke();

    // Cross braces
    ctx.strokeStyle = "rgba(138, 180, 230, 0.45)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(cx - 6, baseY - 76);
    ctx.lineTo(cx + 5, baseY - 92);
    ctx.moveTo(cx + 6, baseY - 76);
    ctx.lineTo(cx - 5, baseY - 92);
    ctx.stroke();

    // Rotating anemometer cups on left crossbar
    const anemX = cx - 32;
    const anemY = baseY - 118;
    ctx.strokeStyle = "#b8d4f5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(anemX, baseY - 108);
    ctx.lineTo(anemX, anemY);
    ctx.stroke();

    for (let i = 0; i < 3; i += 1) {
      const angle = gameState.anemometerPhase + (i * Math.PI * 2) / 3;
      const cupOffsetX = Math.cos(angle) * 14;
      const cupScale = 0.65 + 0.35 * (Math.sin(angle) * 0.5 + 0.5);
      ctx.strokeStyle = "rgba(184, 212, 245, 0.75)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(anemX, anemY);
      ctx.lineTo(anemX + cupOffsetX, anemY);
      ctx.stroke();

      ctx.fillStyle = "#4cc9f0";
      ctx.beginPath();
      ctx.arc(anemX + cupOffsetX, anemY, 3.2 * cupScale, 0, Math.PI * 2);
      ctx.fill();
    }

    // Wind vane on right crossbar
    const vaneX = cx + 32;
    const vaneY = baseY - 118;
    ctx.strokeStyle = "#b8d4f5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(vaneX, baseY - 108);
    ctx.lineTo(vaneX, vaneY);
    ctx.stroke();

    ctx.save();
    ctx.translate(vaneX, vaneY);
    ctx.rotate(gameState.windAngle);
    ctx.strokeStyle = "#e6f1ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-14, 0);
    ctx.lineTo(14, 0);
    ctx.stroke();
    ctx.fillStyle = "#34d399";
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(9, -4);
    ctx.lineTo(9, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Top beacon
    const beaconGlow = 0.55 + 0.45 * Math.sin(gameState.elapsed * 3.2);
    ctx.fillStyle = `rgba(76, 201, 240, ${beaconGlow.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(cx, baseY - 142, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e6f8ff";
    ctx.beginPath();
    ctx.arc(cx, baseY - 142, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawHudOverlay() {
    ctx.save();

    // Corner framing ticks
    const tick = 16;
    const pad = 18;
    ctx.strokeStyle = "rgba(76, 201, 240, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(pad, pad + tick);
    ctx.lineTo(pad, pad);
    ctx.lineTo(pad + tick, pad);
    // Top-right
    ctx.moveTo(LOGICAL_WIDTH - pad - tick, pad);
    ctx.lineTo(LOGICAL_WIDTH - pad, pad);
    ctx.lineTo(LOGICAL_WIDTH - pad, pad + tick);
    // Bottom-left
    ctx.moveTo(pad, LOGICAL_HEIGHT - pad - tick);
    ctx.lineTo(pad, LOGICAL_HEIGHT - pad);
    ctx.lineTo(pad + tick, LOGICAL_HEIGHT - pad);
    // Bottom-right
    ctx.moveTo(LOGICAL_WIDTH - pad - tick, LOGICAL_HEIGHT - pad);
    ctx.lineTo(LOGICAL_WIDTH - pad, LOGICAL_HEIGHT - pad);
    ctx.lineTo(LOGICAL_WIDTH - pad, LOGICAL_HEIGHT - pad - tick);
    ctx.stroke();

    // Title plaque inside top-left
    ctx.fillStyle = "#e6f1ff";
    ctx.font = '600 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillText("WEATHER STATION", 40, 50);

    ctx.fillStyle = "#4cc9f0";
    ctx.font = '500 11.5px "Cascadia Code", Consolas, monospace';
    ctx.fillText(`SIMULATION G0281 CORE · ${gameState.status}`, 40, 70);

    // Compact live telemetry panel in top-right
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(230, 241, 255, 0.9)";
    ctx.font = '500 12px "Cascadia Code", Consolas, monospace';
    ctx.fillText(`SCORE ${String(gameState.score).padStart(4, "0")} · LVL ${gameState.currentLevel}`, LOGICAL_WIDTH - 40, 50);
    ctx.fillStyle = "rgba(142, 169, 204, 0.9)";
    ctx.fillText(`ATTEMPTS ${gameState.attemptsLeft} · T ${gameState.timer.toFixed(1)}S`, LOGICAL_WIDTH - 40, 68);
    ctx.fillText(`WIND ${gameState.windSpeed.toFixed(1)} KT · DPR ${viewport.dpr.toFixed(2)}x`, LOGICAL_WIDTH - 40, 86);

    // Footer status inside canvas
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(142, 169, 204, 0.72)";
    ctx.font = '500 11px "Cascadia Code", Consolas, monospace';
    const sensorLabel = gameState.deployedSensor ? "DEPLOYED" : "NONE";
    ctx.fillText(
      `LOGICAL ${LOGICAL_WIDTH}×${LOGICAL_HEIGHT} · SENSOR: ${sensorLabel}`,
      40,
      LOGICAL_HEIGHT - 36
    );

    ctx.textAlign = "right";
    ctx.fillText(
      `FRAME ${String(gameState.frameCount).padStart(6, "0")} · DT ${(gameState.dt * 1000).toFixed(1)}MS`,
      LOGICAL_WIDTH - 40,
      LOGICAL_HEIGHT - 36
    );

    ctx.restore();
  }

  function render() {
    drawSkyAndGrid();
    drawStars();
    drawWindStreaks();
    drawTerrainAndStation();
    drawHudOverlay();
  }

  let lastTimestamp = 0;

  function loop(timestamp) {
    if (lastTimestamp === 0) {
      lastTimestamp = timestamp;
    }

    const rawDt = Math.max(0, (timestamp - lastTimestamp) / 1000);
    lastTimestamp = timestamp;

    // Clamped delta time to prevent simulation instability after tab switches
    const dt = Math.min(rawDt, MAX_DT);
    gameState.rawDt = rawDt;

    if (rawDt > 0) {
      gameState.fps = 1 / rawDt;
      gameState.fpsSmooth = gameState.fpsSmooth * 0.92 + gameState.fps * 0.08;
    }

    update(dt);
    render();

    window.requestAnimationFrame(loop);
  }

  function bindEvents() {
    if (listenersBound) {
      return;
    }
    listenersBound = true;

    window.addEventListener("resize", resizeCanvas);

    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(resizeCanvas);
      resizeObserver.observe(canvasStage);
    }

    if (startBtn) {
      startBtn.addEventListener("click", () => {
        resetLevel(1);
      });
    }

    if (restartBtn) {
      restartBtn.addEventListener("click", () => {
        const targetLevel =
          gameState.status === GameStates.MENU ? 1 : gameState.currentLevel;
        resetLevel(targetLevel);
      });
    }

    if (winReplayBtn) {
      winReplayBtn.addEventListener("click", () => {
        resetLevel(1);
      });
    }

    if (loseRestartBtn) {
      loseRestartBtn.addEventListener("click", () => {
        resetLevel(gameState.currentLevel);
      });
    }
  }

  function init() {
    resizeCanvas();
    bindEvents();

    // Start in MENU with clean initial state and entities
    gameState.status = GameStates.MENU;
    updateDomReadout();

    render();
    window.requestAnimationFrame(loop);
  }

  // Expose controlled API for inspection and upcoming UI/state hooks
  window.WeatherStation = Object.freeze({
    GameStates,
    gameState,
    resetLevel,
    setState(nextState) {
      if (Object.values(GameStates).includes(nextState)) {
        gameState.status = nextState;
        updateDomReadout();
      }
    },
  });

  init();
})();
