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
  const winSummaryEl = document.getElementById("winSummary");
  const loseSummaryEl = document.getElementById("loseSummary");
  const forecastFeedbackEl = document.getElementById("forecastFeedback");
  const startBtn = document.getElementById("startBtn");
  const winReplayBtn = document.getElementById("winReplayBtn");
  const loseRestartBtn = document.getElementById("loseRestartBtn");

  // Forecast prediction panel elements
  const sensorProgressEl = document.getElementById("sensorProgress");
  const submitForecastBtn = document.getElementById("submitForecastBtn");
  const weatherChoiceBtns = Array.from(
    typeof document.querySelectorAll === "function"
      ? document.querySelectorAll(".weather-choice-btn")
      : []
  );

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
  const CORRECT_FORECAST_POINTS = 100;
  const LEVEL_2_TIME_BONUS_PER_SECOND = 2;
  const WEATHER_HINTS = Object.freeze({
    SUNNY: "Warm air, light wind, and high pressure signal sunny skies.",
    WINDY: "High wind with mild air and steady pressure signals windy weather.",
    RAINY: "Cool air, moderate wind, and falling pressure signal rainy weather.",
    STORMY: "Low pressure and high wind signals a storm.",
  });
  const MOUNTING_SLOT_RADIUS = 38;
  const SENSOR_RADIUS = 28;
  const DOCK_RECT = Object.freeze({ x: 24, y: 450, width: 912, height: 80 }); // y = 450 to y = 530

  // Color-coded sensor tool definitions matching the three station mounting slots
  const SENSOR_CONFIGS = Object.freeze({
    WIND: Object.freeze({
      type: "WIND",
      name: "Anemometer",
      color: "#22d3ee",
      glow: "rgba(34, 211, 238, 0.34)",
      bgDark: "#072c3c",
      homeX: 240,
      homeY: 484,
      unit: "km/h",
    }),
    TEMP: Object.freeze({
      type: "TEMP",
      name: "Thermometer",
      color: "#fbbf24",
      glow: "rgba(251, 191, 36, 0.34)",
      bgDark: "#3a2808",
      homeX: 480,
      homeY: 484,
      unit: "°C",
    }),
    PRESSURE: Object.freeze({
      type: "PRESSURE",
      name: "Barometer",
      color: "#a78bfa",
      glow: "rgba(167, 139, 250, 0.34)",
      bgDark: "#241942",
      homeX: 720,
      homeY: 484,
      unit: "hPa",
    }),
  });

  /**
   * Represents a draggable, color-coded weather station sensor tool.
   */
  class Sensor {
    constructor({
      type,
      name,
      color,
      glow,
      bgDark,
      homeX,
      homeY,
      radius = SENSOR_RADIUS,
      value = 0,
      unit = "",
      trend = "steady",
    }) {
      this.type = type;
      this.name = name || type;
      this.color = color || "#22d3ee";
      this.glow = glow || "rgba(34, 211, 238, 0.34)";
      this.bgDark = bgDark || "#0b2438";
      this.homeX = homeX;
      this.homeY = homeY;
      this.x = homeX;
      this.y = homeY;
      this.radius = radius;
      this.deployed = false;
      this.returning = false;
      this.slotId = null;
      this.baseValue = value;
      this.value = value;
      this.unit = unit;
      this.trend = trend; // "rising" | "falling" | "steady"
      this.phaseOffset =
        type === "WIND" ? 0.0 : type === "TEMP" ? 2.1 : 4.2;
      this.noiseOffset = 0;
      this.prevValue = value;
      this.trendTimer = 0;
      this.hovered = false;
      this.hoverScale = 1;
    }

    reset() {
      this.x = this.homeX;
      this.y = this.homeY;
      this.deployed = false;
      this.returning = false;
      this.slotId = null;
      this.value = this.baseValue;
      this.prevValue = this.baseValue;
      this.noiseOffset = 0;
      this.trendTimer = 0;
      this.hovered = false;
      this.hoverScale = 1;
    }

    containsPoint(px, py, padding = 0) {
      const dx = px - this.x;
      const dy = py - this.y;
      const hitR = this.radius * this.hoverScale + padding;
      return dx * dx + dy * dy <= hitR * hitR;
    }

    draw(renderCtx) {
      renderCtx.save();

      // Subtle smooth scale-up around sensor center when hovered
      if (this.hoverScale !== 1) {
        renderCtx.translate(this.x, this.y);
        renderCtx.scale(this.hoverScale, this.hoverScale);
        renderCtx.translate(-this.x, -this.y);
      }

      // Subtle contact shadow
      renderCtx.fillStyle = "rgba(3, 10, 22, 0.45)";
      renderCtx.beginPath();
      renderCtx.ellipse(this.x, this.y + this.radius * 0.72, this.radius * 0.85, 6, 0, 0, Math.PI * 2);
      renderCtx.fill();

      // Soft outer halo ring (plus soft white glow on pointer hover)
      if (this.hovered) {
        renderCtx.save();
        renderCtx.shadowColor = "rgba(255, 255, 255, 0.9)";
        renderCtx.shadowBlur = 18;
        renderCtx.strokeStyle = "rgba(255, 255, 255, 0.82)";
        renderCtx.lineWidth = 3;
        renderCtx.beginPath();
        renderCtx.arc(this.x, this.y, this.radius + 3.5, 0, Math.PI * 2);
        renderCtx.stroke();
        renderCtx.restore();
      } else {
        renderCtx.strokeStyle = this.glow;
        renderCtx.lineWidth = this.deployed ? 5 : 4;
        renderCtx.beginPath();
        renderCtx.arc(this.x, this.y, this.radius + 3, 0, Math.PI * 2);
        renderCtx.stroke();
      }

      // Vibrant gradient badge body
      const bodyGrad = renderCtx.createRadialGradient(
        this.x - this.radius * 0.28,
        this.y - this.radius * 0.32,
        4,
        this.x,
        this.y,
        this.radius
      );
      bodyGrad.addColorStop(0, "#193657");
      bodyGrad.addColorStop(0.68, this.bgDark);
      bodyGrad.addColorStop(1, "#051120");
      renderCtx.fillStyle = bodyGrad;
      renderCtx.beginPath();
      renderCtx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
      renderCtx.fill();

      // Crisp colored rim
      renderCtx.strokeStyle = this.color;
      renderCtx.lineWidth = 2.6;
      renderCtx.beginPath();
      renderCtx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
      renderCtx.stroke();

      // Subtle upper specular highlight arc
      renderCtx.strokeStyle = "rgba(255, 255, 255, 0.24)";
      renderCtx.lineWidth = 1.6;
      renderCtx.lineCap = "round";
      renderCtx.beginPath();
      renderCtx.arc(this.x, this.y, this.radius - 4, -Math.PI * 0.78, -Math.PI * 0.22);
      renderCtx.stroke();

      // Clean vector icon per sensor type
      if (this.type === "WIND") {
        this.drawAnemometerIcon(renderCtx);
      } else if (this.type === "TEMP") {
        this.drawThermometerIcon(renderCtx);
      } else if (this.type === "PRESSURE") {
        this.drawBarometerIcon(renderCtx);
      }

      renderCtx.restore();
    }

    drawAnemometerIcon(renderCtx) {
      const spin = gameState.elapsed * (this.deployed ? 3.2 : 1.0);
      renderCtx.save();
      renderCtx.translate(this.x, this.y);
      renderCtx.rotate(spin);

      // Three spinning cup arms
      renderCtx.strokeStyle = "#e0f7ff";
      renderCtx.lineWidth = 2.2;
      renderCtx.lineCap = "round";
      for (let i = 0; i < 3; i += 1) {
        const a = (i * Math.PI * 2) / 3;
        const endX = Math.cos(a) * 12.5;
        const endY = Math.sin(a) * 12.5;
        renderCtx.beginPath();
        renderCtx.moveTo(0, 0);
        renderCtx.lineTo(endX, endY);
        renderCtx.stroke();

        renderCtx.fillStyle = this.color;
        renderCtx.beginPath();
        renderCtx.arc(endX, endY, 4.2, a - Math.PI * 0.15, a + Math.PI * 1.15);
        renderCtx.closePath();
        renderCtx.fill();
      }

      // Center rotor hub
      renderCtx.fillStyle = "#f8fdff";
      renderCtx.beginPath();
      renderCtx.arc(0, 0, 3.6, 0, Math.PI * 2);
      renderCtx.fill();

      renderCtx.restore();
    }

    drawThermometerIcon(renderCtx) {
      const cx = this.x;
      const cy = this.y;

      // Graduation tick marks
      renderCtx.strokeStyle = "rgba(255, 240, 200, 0.72)";
      renderCtx.lineWidth = 1.4;
      for (let t = 0; t < 3; t += 1) {
        const ty = cy - 9 + t * 5.2;
        renderCtx.beginPath();
        renderCtx.moveTo(cx + 5.5, ty);
        renderCtx.lineTo(cx + 10.5, ty);
        renderCtx.stroke();
      }

      // Glass outer tube & bulb
      renderCtx.fillStyle = "rgba(255, 246, 224, 0.18)";
      renderCtx.strokeStyle = "#fef3c7";
      renderCtx.lineWidth = 2;
      renderCtx.beginPath();
      renderCtx.roundRect(cx - 4.2, cy - 15, 8.4, 21, 4.2);
      renderCtx.fill();
      renderCtx.stroke();

      renderCtx.beginPath();
      renderCtx.arc(cx, cy + 9.5, 6.8, 0, Math.PI * 2);
      renderCtx.fill();
      renderCtx.stroke();

      // Mercury level scaled gently by trend
      const levelNorm = this.trend === "rising" ? 0.78 : this.trend === "falling" ? 0.42 : 0.6;
      const fillH = 6 + levelNorm * 12;
      renderCtx.fillStyle = this.color;
      renderCtx.beginPath();
      renderCtx.roundRect(cx - 2.2, cy + 6 - fillH, 4.4, fillH + 2, 2);
      renderCtx.fill();

      renderCtx.beginPath();
      renderCtx.arc(cx, cy + 9.5, 4.8, 0, Math.PI * 2);
      renderCtx.fill();

      // Tiny glossy bulb glint
      renderCtx.fillStyle = "rgba(255, 255, 255, 0.65)";
      renderCtx.beginPath();
      renderCtx.arc(cx - 1.8, cy + 7.6, 1.5, 0, Math.PI * 2);
      renderCtx.fill();
    }

    drawBarometerIcon(renderCtx) {
      const cx = this.x;
      const cy = this.y + 1;
      const dialR = 13.5;

      // Inner dial ring
      renderCtx.fillStyle = "rgba(18, 12, 36, 0.68)";
      renderCtx.strokeStyle = "#ede9fe";
      renderCtx.lineWidth = 1.9;
      renderCtx.beginPath();
      renderCtx.arc(cx, cy, dialR, 0, Math.PI * 2);
      renderCtx.fill();
      renderCtx.stroke();

      // Scale ticks around upper dial arc
      renderCtx.strokeStyle = "rgba(221, 214, 254, 0.85)";
      renderCtx.lineWidth = 1.4;
      for (let t = 0; t <= 4; t += 1) {
        const a = Math.PI * 0.82 + (t / 4) * Math.PI * 1.36;
        renderCtx.beginPath();
        renderCtx.moveTo(cx + Math.cos(a) * (dialR - 4.2), cy + Math.sin(a) * (dialR - 4.2));
        renderCtx.lineTo(cx + Math.cos(a) * (dialR - 1.8), cy + Math.sin(a) * (dialR - 1.8));
        renderCtx.stroke();
      }

      // Colored indicator arc
      renderCtx.strokeStyle = this.color;
      renderCtx.lineWidth = 2.1;
      renderCtx.beginPath();
      renderCtx.arc(cx, cy, dialR - 3, Math.PI * 0.85, Math.PI * 1.75);
      renderCtx.stroke();

      // Needle subtly reacting to trend
      const baseAngle =
        this.trend === "rising"
          ? -Math.PI * 0.25
          : this.trend === "falling"
          ? Math.PI * 1.1
          : -Math.PI * 0.55;
      const needleAngle = baseAngle + Math.sin(gameState.elapsed * 2.0) * 0.12;
      renderCtx.strokeStyle = "#f5f3ff";
      renderCtx.lineWidth = 2;
      renderCtx.lineCap = "round";
      renderCtx.beginPath();
      renderCtx.moveTo(cx, cy);
      renderCtx.lineTo(cx + Math.cos(needleAngle) * 9.5, cy + Math.sin(needleAngle) * 9.5);
      renderCtx.stroke();

      // Center cap
      renderCtx.fillStyle = this.color;
      renderCtx.beginPath();
      renderCtx.arc(cx, cy, 2.7, 0, Math.PI * 2);
      renderCtx.fill();
    }
  }

  function createSensors(targetWeather = gameState.targetWeather) {
    const weather = targetWeather || createTargetWeather(1);
    const pattern = WEATHER_PATTERNS[weather.condition] || WEATHER_PATTERNS.SUNNY;
    return [
      new Sensor({
        ...SENSOR_CONFIGS.WIND,
        value: weather.windSpeed,
        trend: pattern.wind.trend,
      }),
      new Sensor({
        ...SENSOR_CONFIGS.TEMP,
        value: weather.temperatureC,
        trend: pattern.temp.trend,
      }),
      new Sensor({
        ...SENSOR_CONFIGS.PRESSURE,
        value: weather.pressureHpa,
        trend: pattern.pressure.trend,
      }),
    ];
  }

  // Target sensor mounting slots positioned across the three station zones (within 960x540)
  function createMountingSlots() {
    return [
      {
        id: "WIND",
        x: 154,
        y: 224,
        radius: MOUNTING_SLOT_RADIUS,
        label: "WIND",
        occupiedBy: null,
        color: "#22d3ee",
        glow: "rgba(34, 211, 238, 0.34)",
        labelY: 278,
      },
      {
        id: "TEMP",
        x: 555,
        y: 334,
        radius: MOUNTING_SLOT_RADIUS,
        label: "TEMP",
        occupiedBy: null,
        color: "#fbbf24",
        glow: "rgba(251, 191, 36, 0.34)",
        labelY: 280,
      },
      {
        id: "PRESSURE",
        x: 788,
        y: 330,
        radius: MOUNTING_SLOT_RADIUS,
        label: "PRESSURE",
        occupiedBy: null,
        color: "#a78bfa",
        glow: "rgba(167, 139, 250, 0.34)",
        labelY: 276,
      },
    ];
  }

  const mountingSlots = createMountingSlots();

  // Weather simulation engine patterns with realistic meteorological ranges
  const WEATHER_PATTERNS = Object.freeze({
    SUNNY: Object.freeze({
      id: "SUNNY",
      label: "Sunny",
      description: "Light breeze, warm air, high steady pressure",
      wind: Object.freeze({ min: 5, max: 18, unit: "km/h", amp: 2.0, freq: 0.55, noise: 0.45, trend: "steady" }),
      temp: Object.freeze({ min: 24, max: 32, unit: "°C", amp: 0.8, freq: 0.26, noise: 0.16, trend: "rising" }),
      pressure: Object.freeze({ min: 1018, max: 1028, unit: "hPa", amp: 1.2, freq: 0.22, noise: 0.25, trend: "rising" }),
      humidityPct: 48,
      windDirectionDeg: 95,
    }),
    WINDY: Object.freeze({
      id: "WINDY",
      label: "Windy",
      description: "Brisk gusts, mild temperature, moderate pressure",
      wind: Object.freeze({ min: 32, max: 52, unit: "km/h", amp: 4.5, freq: 1.05, noise: 1.0, trend: "rising" }),
      temp: Object.freeze({ min: 16, max: 23, unit: "°C", amp: 0.9, freq: 0.34, noise: 0.2, trend: "steady" }),
      pressure: Object.freeze({ min: 1006, max: 1014, unit: "hPa", amp: 1.6, freq: 0.3, noise: 0.3, trend: "steady" }),
      humidityPct: 56,
      windDirectionDeg: 265,
    }),
    RAINY: Object.freeze({
      id: "RAINY",
      label: "Rainy",
      description: "Steady wind, cool air, falling pressure",
      wind: Object.freeze({ min: 18, max: 34, unit: "km/h", amp: 3.0, freq: 0.72, noise: 0.65, trend: "steady" }),
      temp: Object.freeze({ min: 12, max: 18, unit: "°C", amp: 0.7, freq: 0.28, noise: 0.18, trend: "falling" }),
      pressure: Object.freeze({ min: 998, max: 1007, unit: "hPa", amp: 1.8, freq: 0.34, noise: 0.35, trend: "falling" }),
      humidityPct: 86,
      windDirectionDeg: 210,
    }),
    STORMY: Object.freeze({
      id: "STORMY",
      label: "Stormy",
      description: "Strong gale gusts, cooler air, deep low pressure",
      wind: Object.freeze({ min: 54, max: 82, unit: "km/h", amp: 6.2, freq: 1.4, noise: 1.5, trend: "rising" }),
      temp: Object.freeze({ min: 10, max: 16, unit: "°C", amp: 1.1, freq: 0.42, noise: 0.24, trend: "falling" }),
      pressure: Object.freeze({ min: 980, max: 995, unit: "hPa", amp: 2.2, freq: 0.46, noise: 0.45, trend: "falling" }),
      humidityPct: 92,
      windDirectionDeg: 235,
    }),
  });

  const WEATHER_PATTERN_KEYS = Object.freeze(Object.keys(WEATHER_PATTERNS));

  function randomInRange(min, max, decimals = 1) {
    const raw = min + Math.random() * (max - min);
    const factor = 10 ** decimals;
    return Math.round(raw * factor) / factor;
  }

  function pickTargetWeather(patternKey = null) {
    const resolvedKey =
      patternKey && WEATHER_PATTERNS[patternKey]
        ? patternKey
        : WEATHER_PATTERN_KEYS[Math.floor(Math.random() * WEATHER_PATTERN_KEYS.length)];
    const pattern = WEATHER_PATTERNS[resolvedKey];

    // Keep baseline slightly inset from hard bounds so sin+noise stays comfortably realistic
    const windMargin = (pattern.wind.max - pattern.wind.min) * 0.2;
    const tempMargin = (pattern.temp.max - pattern.temp.min) * 0.2;
    const pressureMargin = (pattern.pressure.max - pattern.pressure.min) * 0.2;

    return {
      pattern: resolvedKey,
      condition: resolvedKey,
      label: pattern.label,
      description: pattern.description,
      windSpeed: randomInRange(pattern.wind.min + windMargin, pattern.wind.max - windMargin, 1),
      temperatureC: randomInRange(pattern.temp.min + tempMargin, pattern.temp.max - tempMargin, 1),
      pressureHpa: randomInRange(
        pattern.pressure.min + pressureMargin,
        pattern.pressure.max - pressureMargin,
        0
      ),
      windDirectionDeg: pattern.windDirectionDeg,
      humidityPct: pattern.humidityPct,
      ranges: {
        wind: pattern.wind,
        temp: pattern.temp,
        pressure: pattern.pressure,
      },
    };
  }

  // Baseline level definitions used by resetLevel() to populate targetWeather cleanly
  const LEVEL_CONFIGS = Object.freeze({
    1: {
      level: 1,
      state: GameStates.LEVEL_1,
      timeLimit: null, // Training mode (untimed)
      defaultPattern: "SUNNY",
    },
    2: {
      level: 2,
      state: GameStates.LEVEL_2,
      timeLimit: LEVEL_2_COUNTDOWN_SECONDS,
      defaultPattern: null, // Randomized from WEATHER_PATTERNS on start
    },
  });

  function createTargetWeather(levelNumber, patternKey = null) {
    const config = LEVEL_CONFIGS[levelNumber] || LEVEL_CONFIGS[1];
    return pickTargetWeather(patternKey || config.defaultPattern);
  }

  function createLevelEntities(levelNumber, targetWeather) {
    const weather = targetWeather || createTargetWeather(levelNumber);
    const isStrongWind = weather.condition === "WINDY" || weather.condition === "STORMY";
    const windMultiplier =
      weather.condition === "STORMY" ? 1.85 : weather.condition === "WINDY" ? 1.45 : weather.condition === "RAINY" ? 1.15 : 1.0;
    return {
      stars: createStars(42),
      windStreaks: createWindStreaks(isStrongWind ? 26 : 18, windMultiplier),
      sensors: createSensors(weather),
      particles: [],
    };
  }

  const initialTargetWeather = createTargetWeather(1);

  // Centralized game state & global simulation data
  const gameState = {
    status: GameStates.MENU,
    score: 0,
    timer: 0,
    currentLevel: 1,
    attemptsLeft: DEFAULT_ATTEMPTS,
    targetWeather: initialTargetWeather,
    deployedSensor: null,
    selectedForecast: null,
    mountingSlots,
    hoveredSensor: null,
    draggedSensor: null,
    activePointerId: null,
    dragOffsetX: 0,
    dragOffsetY: 0,
    pointer: { x: -1, y: -1, inside: false },

    // Runtime & rendering metrics
    elapsed: 0,
    dt: 0,
    rawDt: 0,
    fps: 60,
    fpsSmooth: 60,
    frameCount: 0,
    uiSyncTimer: 0,

    // Ambient atmosphere state
    windSpeed: initialTargetWeather.windSpeed, // km/h
    windAngle: 0,
    anemometerPhase: 0,
    radarPhase: 0,

    // All dynamic/drawable world entities
    entities: createLevelEntities(1, initialTargetWeather),
  };

  let listenersBound = false;
  let resizeObserver = null;
  let feedbackTimeoutId = null;
  let advanceLevelTimeoutId = null;
  let roundResolved = false;

  function clearScheduledTimers() {
    if (feedbackTimeoutId !== null) {
      clearTimeout(feedbackTimeoutId);
      feedbackTimeoutId = null;
    }
    if (advanceLevelTimeoutId !== null) {
      clearTimeout(advanceLevelTimeoutId);
      advanceLevelTimeoutId = null;
    }
  }

  function showForecastFeedback(message, tone = "info", durationMs = 4000) {
    if (feedbackTimeoutId !== null) {
      clearTimeout(feedbackTimeoutId);
      feedbackTimeoutId = null;
    }
    if (!forecastFeedbackEl) {
      return;
    }
    forecastFeedbackEl.textContent = message;
    forecastFeedbackEl.classList.remove("is-correct", "is-hint", "is-info");
    if (tone) {
      forecastFeedbackEl.classList.add(`is-${tone}`);
    }
    forecastFeedbackEl.classList.add("is-visible");

    if (durationMs > 0) {
      feedbackTimeoutId = setTimeout(() => {
        forecastFeedbackEl.classList.remove("is-visible");
        feedbackTimeoutId = null;
      }, durationMs);
    }
  }

  function hideForecastFeedback() {
    if (feedbackTimeoutId !== null) {
      clearTimeout(feedbackTimeoutId);
      feedbackTimeoutId = null;
    }
    if (forecastFeedbackEl) {
      forecastFeedbackEl.textContent = "";
      forecastFeedbackEl.classList.remove("is-visible", "is-correct", "is-hint", "is-info");
    }
  }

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
  function resetLevel(levelNumber = 1, patternKey = null) {
    clearScheduledTimers();
    hideForecastFeedback();
    roundResolved = false;

    const normalizedLevel = LEVEL_CONFIGS[levelNumber] ? levelNumber : 1;
    const config = LEVEL_CONFIGS[normalizedLevel];

    gameState.currentLevel = normalizedLevel;
    gameState.status = config.state;
    if (normalizedLevel === 1) {
      gameState.score = 0;
    }
    gameState.timer = config.timeLimit !== null ? config.timeLimit : 0;
    gameState.attemptsLeft = DEFAULT_ATTEMPTS;
    gameState.targetWeather = createTargetWeather(normalizedLevel, patternKey || null);
    gameState.deployedSensor = null;
    gameState.selectedForecast = null;
    gameState.hoveredSensor = null;
    gameState.draggedSensor = null;
    gameState.activePointerId = null;
    gameState.dragOffsetX = 0;
    gameState.dragOffsetY = 0;
    if (winSummaryEl) {
      winSummaryEl.textContent =
        "All weather station readings matched the target atmospheric conditions.";
    }
    if (loseSummaryEl) {
      loseSummaryEl.textContent =
        "The forecast window closed before calibration succeeded. Re-engage and try again.";
    }
    if (canvas && canvas.style) {
      canvas.style.cursor = "default";
    }

    // Clear all mounting slots in place so external references stay valid
    for (let i = 0; i < mountingSlots.length; i += 1) {
      mountingSlots[i].occupiedBy = null;
    }

    // Reset weather instrument kinematics and transient entity collections
    gameState.windSpeed = gameState.targetWeather.windSpeed;
    gameState.windAngle = 0;
    gameState.anemometerPhase = 0;
    gameState.radarPhase = 0;
    gameState.entities = createLevelEntities(normalizedLevel, gameState.targetWeather);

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

  const REQUIRED_SENSOR_TYPES = Object.freeze(["WIND", "TEMP", "PRESSURE"]);

  function getDeployedSensorCount() {
    let count = 0;
    for (let i = 0; i < REQUIRED_SENSOR_TYPES.length; i += 1) {
      const slotType = REQUIRED_SENSOR_TYPES[i];
      const slot = mountingSlots.find((s) => s.id === slotType);
      if (slot && slot.occupiedBy && slot.occupiedBy.deployed) {
        count += 1;
      }
    }
    return count;
  }

  function areAllSensorsDeployed() {
    return getDeployedSensorCount() === REQUIRED_SENSOR_TYPES.length;
  }

  function syncPredictionPanel() {
    const deployedCount = getDeployedSensorCount();
    const allDeployed = deployedCount === REQUIRED_SENSOR_TYPES.length;

    if (sensorProgressEl) {
      sensorProgressEl.textContent = `${deployedCount}/${REQUIRED_SENSOR_TYPES.length}`;
      sensorProgressEl.classList.toggle("is-ready", allDeployed);
    }

    for (let i = 0; i < weatherChoiceBtns.length; i += 1) {
      const btn = weatherChoiceBtns[i];
      const weatherKey = btn.dataset ? btn.dataset.weather : btn.getAttribute("data-weather");
      const isSelected = weatherKey === gameState.selectedForecast;
      btn.classList.toggle("is-selected", isSelected);
      btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
    }

    if (submitForecastBtn) {
      const canSubmit = allDeployed && isPlayState() && !roundResolved;
      submitForecastBtn.disabled = !canSubmit;
      submitForecastBtn.title = allDeployed
        ? "Submit your forecast prediction"
        : "Deploy WIND, TEMP, and PRESSURE sensors before submitting";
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
    syncPredictionPanel();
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
        roundResolved = true;
        if (loseSummaryEl) {
          loseSummaryEl.textContent =
            "Time expired before submitting the forecast. Re-engage and try again.";
        }
        hideForecastFeedback();
        gameState.status = GameStates.LOSE;
        updateDomReadout();
      }
    }

    // Smooth ambient breeze oscillation around current target weather wind speed (km/h)
    const activePattern =
      WEATHER_PATTERNS[gameState.targetWeather?.condition] || WEATHER_PATTERNS.SUNNY;
    const baseWind = gameState.targetWeather ? gameState.targetWeather.windSpeed : 12.0;
    gameState.windSpeed = Math.max(
      0,
      baseWind +
        Math.sin(gameState.elapsed * activePattern.wind.freq) * activePattern.wind.amp +
        Math.sin(gameState.elapsed * 1.4) * 0.9
    );
    gameState.windAngle = Math.sin(gameState.elapsed * 0.4) * 0.22;
    gameState.anemometerPhase += dt * (1.8 + gameState.windSpeed * 0.14);
    gameState.radarPhase = (gameState.radarPhase + dt * 0.65) % 1;

    // Advance drifting wind streaks
    const { windStreaks, sensors } = gameState.entities;
    for (let i = 0; i < windStreaks.length; i += 1) {
      const streak = windStreaks[i];
      streak.x += (streak.speed + gameState.windSpeed * 2.1) * dt;
      if (streak.x - streak.length > LOGICAL_WIDTH) {
        streak.x = -streak.length;
      }
    }

    // Smoothly interpolate hover scale, dock return, and live sensor reading fluctuations
    const scaleStep = Math.min(1, dt * 14);
    const returnStep = 1 - Math.exp(-14 * dt);
    for (let i = 0; i < sensors.length; i += 1) {
      const sensor = sensors[i];
      const targetScale = sensor.hovered ? 1.1 : 1.0;
      sensor.hoverScale += (targetScale - sensor.hoverScale) * scaleStep;
      if (Math.abs(targetScale - sensor.hoverScale) < 0.002) {
        sensor.hoverScale = targetScale;
      }

      if (sensor.returning && !sensor.deployed && sensor !== gameState.draggedSensor) {
        sensor.x += (sensor.homeX - sensor.x) * returnStep;
        sensor.y += (sensor.homeY - sensor.y) * returnStep;
        if (Math.hypot(sensor.homeX - sensor.x, sensor.homeY - sensor.y) < 0.75) {
          sensor.x = sensor.homeX;
          sensor.y = sensor.homeY;
          sensor.returning = false;
        }
      }

      // Gentle live weather fluctuations (sine wave + small smoothed noise) on deployed sensors
      if (sensor.deployed) {
        const spec =
          sensor.type === "WIND"
            ? activePattern.wind
            : sensor.type === "TEMP"
            ? activePattern.temp
            : activePattern.pressure;
        const decimals = sensor.type === "PRESSURE" ? 0 : 1;
        const wave = Math.sin(gameState.elapsed * spec.freq + sensor.phaseOffset) * spec.amp;
        const targetNoise = (Math.random() * 2 - 1) * spec.noise;
        const noiseAlpha = Math.min(1, dt * 3.5);
        sensor.noiseOffset += (targetNoise - sensor.noiseOffset) * noiseAlpha;

        const fluctuated = Math.max(
          spec.min,
          Math.min(spec.max, sensor.baseValue + wave + sensor.noiseOffset)
        );
        const factor = 10 ** decimals;
        sensor.value = Math.round(fluctuated * factor) / factor;

        sensor.trendTimer += dt;
        if (sensor.trendTimer >= 0.45) {
          sensor.trendTimer = 0;
          const delta = sensor.value - sensor.prevValue;
          const threshold = sensor.type === "PRESSURE" ? 0.4 : 0.15;
          if (delta > threshold) {
            sensor.trend = "rising";
          } else if (delta < -threshold) {
            sensor.trend = "falling";
          } else {
            sensor.trend = "steady";
          }
          sensor.prevValue = sensor.value;
        }
      }
    }

    // Throttle DOM text updates to keep the loop clean
    gameState.uiSyncTimer += dt;
    if (gameState.uiSyncTimer >= 0.2) {
      gameState.uiSyncTimer = 0;
      updateDomReadout();
    }
  }

  // Logical coordinate bounds for the three interactive station zones (within 960x540)
  const ZONES = Object.freeze({
    windTower: Object.freeze({ id: "windTower", label: "WIND TOWER", x: 58, y: 132, width: 196, height: 288 }),
    groundStation: Object.freeze({ id: "groundStation", label: "GROUND STATION", x: 326, y: 294, width: 300, height: 132 }),
    pressureDeck: Object.freeze({ id: "pressureDeck", label: "COASTAL PRESSURE DECK", x: 660, y: 312, width: 266, height: 120 }),
  });

  /**
   * Draws the complete vibrant 2D weather station scene strictly inside 960x540:
   * layered sky gradient, clouds, distant hills, coastal bay, left wind tower,
   * center ground station platform, and right coastal pressure deck.
   */
  function drawBackground(renderCtx) {
    renderCtx.save();
    renderCtx.beginPath();
    renderCtx.rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    renderCtx.clip();

    drawSkyLayer(renderCtx);
    drawClouds(renderCtx);
    drawDistantHills(renderCtx);
    drawCoastalWater(renderCtx);
    drawForegroundTerrain(renderCtx);
    drawWindTowerZone(renderCtx);
    drawGroundStationZone(renderCtx);
    drawCoastalPressureDeckZone(renderCtx);

    renderCtx.restore();
  }

  function drawSkyLayer(renderCtx) {
    const cond = gameState.targetWeather && gameState.targetWeather.condition;
    const isSquall = cond === "STORMY" || cond === "RAINY";

    // Vibrant layered sky gradient (crisp coastal day in Level 1, dramatic teal-indigo in Squall)
    const sky = renderCtx.createLinearGradient(0, 0, 0, 390);
    if (isSquall) {
      sky.addColorStop(0, "#0b2040");
      sky.addColorStop(0.38, "#164069");
      sky.addColorStop(0.72, "#25688c");
      sky.addColorStop(1, "#5ca2b8");
    } else {
      sky.addColorStop(0, "#0d2f63");
      sky.addColorStop(0.34, "#1b5ea3");
      sky.addColorStop(0.68, "#399bd1");
      sky.addColorStop(0.9, "#7fd1e6");
      sky.addColorStop(1, "#f6d9a8");
    }
    renderCtx.fillStyle = sky;
    renderCtx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Sun disc and warm coastal halo (upper-right balances the tall wind tower on the left)
    const sunX = 768;
    const sunY = 128;
    const sunHalo = renderCtx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 165);
    if (isSquall) {
      sunHalo.addColorStop(0, "rgba(195, 228, 240, 0.55)");
      sunHalo.addColorStop(0.35, "rgba(110, 185, 212, 0.22)");
      sunHalo.addColorStop(1, "rgba(56, 128, 162, 0)");
    } else {
      sunHalo.addColorStop(0, "rgba(255, 246, 204, 0.92)");
      sunHalo.addColorStop(0.28, "rgba(255, 218, 140, 0.42)");
      sunHalo.addColorStop(0.62, "rgba(127, 209, 230, 0.16)");
      sunHalo.addColorStop(1, "rgba(57, 155, 209, 0)");
    }
    renderCtx.fillStyle = sunHalo;
    renderCtx.fillRect(0, 0, LOGICAL_WIDTH, 390);

    renderCtx.fillStyle = isSquall ? "rgba(220, 240, 248, 0.65)" : "#fff4c9";
    renderCtx.beginPath();
    renderCtx.arc(sunX, sunY, 26, 0, Math.PI * 2);
    renderCtx.fill();

    // Subtle atmospheric horizon band glow
    const horizonBand = renderCtx.createLinearGradient(0, 270, 0, 395);
    horizonBand.addColorStop(0, "rgba(135, 220, 240, 0)");
    horizonBand.addColorStop(1, isSquall ? "rgba(92, 162, 184, 0.26)" : "rgba(255, 225, 170, 0.28)");
    renderCtx.fillStyle = horizonBand;
    renderCtx.fillRect(0, 270, LOGICAL_WIDTH, 125);

    // Subtle scientific grid overlay across the upper atmosphere
    renderCtx.save();
    renderCtx.strokeStyle = "rgba(220, 244, 255, 0.055)";
    renderCtx.lineWidth = 1;
    renderCtx.beginPath();
    for (let x = 60; x < LOGICAL_WIDTH; x += 60) {
      renderCtx.moveTo(x + 0.5, 0);
      renderCtx.lineTo(x + 0.5, 390);
    }
    for (let y = 60; y < 390; y += 60) {
      renderCtx.moveTo(0, y + 0.5);
      renderCtx.lineTo(LOGICAL_WIDTH, y + 0.5);
    }
    renderCtx.stroke();
    renderCtx.restore();
  }

  function drawClouds(renderCtx) {
    const cond = gameState.targetWeather && gameState.targetWeather.condition;
    const isSquall = cond === "STORMY" || cond === "RAINY";
    const drift = gameState.elapsed * (isSquall ? 14 : 6);
    const cloudDefs = [
      { baseX: 110, y: 108, scale: 1.0, alpha: isSquall ? 0.42 : 0.72 },
      { baseX: 390, y: 84, scale: 1.25, alpha: isSquall ? 0.48 : 0.65 },
      { baseX: 640, y: 132, scale: 0.9, alpha: isSquall ? 0.36 : 0.58 },
      { baseX: 845, y: 98, scale: 0.78, alpha: isSquall ? 0.42 : 0.55 },
    ];

    renderCtx.save();
    for (let i = 0; i < cloudDefs.length; i += 1) {
      const c = cloudDefs[i];
      // Keep cloud centers drifting cleanly inside 0..960 logical space
      const cx = 60 + ((c.baseX + drift * (0.6 + i * 0.14)) % (LOGICAL_WIDTH - 120));
      const cy = c.y;
      const s = c.scale;

      renderCtx.fillStyle = isSquall
        ? `rgba(176, 204, 224, ${c.alpha})`
        : `rgba(244, 250, 255, ${c.alpha})`;
      renderCtx.beginPath();
      renderCtx.ellipse(cx, cy, 46 * s, 16 * s, 0, 0, Math.PI * 2);
      renderCtx.ellipse(cx - 26 * s, cy + 5 * s, 30 * s, 12 * s, 0, 0, Math.PI * 2);
      renderCtx.ellipse(cx + 28 * s, cy + 6 * s, 32 * s, 11 * s, 0, 0, Math.PI * 2);
      renderCtx.ellipse(cx - 6 * s, cy - 8 * s, 24 * s, 13 * s, 0, 0, Math.PI * 2);
      renderCtx.fill();

      // Soft tinted underside
      renderCtx.fillStyle = isSquall
        ? `rgba(82, 116, 148, ${(c.alpha * 0.5).toFixed(2)})`
        : `rgba(155, 208, 232, ${(c.alpha * 0.45).toFixed(2)})`;
      renderCtx.beginPath();
      renderCtx.ellipse(cx, cy + 9 * s, 44 * s, 6 * s, 0, 0, Math.PI * 2);
      renderCtx.fill();
    }
    renderCtx.restore();
  }

  function drawDistantHills(renderCtx) {
    // Far mountain ridge
    const farGrad = renderCtx.createLinearGradient(0, 260, 0, 395);
    farGrad.addColorStop(0, "#356f9e");
    farGrad.addColorStop(1, "#225078");
    renderCtx.fillStyle = farGrad;
    renderCtx.beginPath();
    renderCtx.moveTo(0, 336);
    renderCtx.quadraticCurveTo(95, 268, 210, 314);
    renderCtx.quadraticCurveTo(325, 258, 455, 318);
    renderCtx.quadraticCurveTo(580, 276, 705, 330);
    renderCtx.quadraticCurveTo(835, 304, LOGICAL_WIDTH, 344);
    renderCtx.lineTo(LOGICAL_WIDTH, 415);
    renderCtx.lineTo(0, 415);
    renderCtx.closePath();
    renderCtx.fill();

    // Subtle sunlit ridge highlight along far hills
    renderCtx.strokeStyle = "rgba(182, 232, 248, 0.25)";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(0, 336);
    renderCtx.quadraticCurveTo(95, 268, 210, 314);
    renderCtx.quadraticCurveTo(325, 258, 455, 318);
    renderCtx.quadraticCurveTo(580, 276, 705, 330);
    renderCtx.quadraticCurveTo(835, 304, LOGICAL_WIDTH, 344);
    renderCtx.stroke();

    // Mid-ground rolling coastal hills
    const midGrad = renderCtx.createLinearGradient(0, 318, 0, 420);
    midGrad.addColorStop(0, "#247d72");
    midGrad.addColorStop(1, "#164e52");
    renderCtx.fillStyle = midGrad;
    renderCtx.beginPath();
    renderCtx.moveTo(0, 358);
    renderCtx.quadraticCurveTo(130, 318, 270, 354);
    renderCtx.quadraticCurveTo(420, 314, 565, 360);
    renderCtx.quadraticCurveTo(645, 342, 720, 376);
    renderCtx.lineTo(720, 425);
    renderCtx.lineTo(0, 425);
    renderCtx.closePath();
    renderCtx.fill();
  }

  function drawCoastalWater(renderCtx) {
    // Shimmering bay water on the right side behind & beneath the pressure deck
    const waterTop = 376;
    const waterGrad = renderCtx.createLinearGradient(0, waterTop, 0, LOGICAL_HEIGHT);
    waterGrad.addColorStop(0, "#1d85ad");
    waterGrad.addColorStop(0.28, "#14638c");
    waterGrad.addColorStop(0.68, "#0d3e63");
    waterGrad.addColorStop(1, "#07243d");
    renderCtx.fillStyle = waterGrad;
    renderCtx.fillRect(620, waterTop, LOGICAL_WIDTH - 620, LOGICAL_HEIGHT - waterTop);

    // Bright horizon waterline sheen
    renderCtx.strokeStyle = "rgba(180, 240, 255, 0.55)";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(620, waterTop + 1);
    renderCtx.lineTo(LOGICAL_WIDTH, waterTop + 1);
    renderCtx.stroke();

    // Sun shimmer column on the water
    const shimmer = renderCtx.createLinearGradient(768, waterTop, 768, 495);
    shimmer.addColorStop(0, "rgba(255, 232, 165, 0.36)");
    shimmer.addColorStop(1, "rgba(255, 232, 165, 0)");
    renderCtx.fillStyle = shimmer;
    renderCtx.fillRect(726, waterTop, 84, 118);

    // Animated wave crests
    renderCtx.save();
    renderCtx.strokeStyle = "rgba(170, 236, 255, 0.34)";
    renderCtx.lineWidth = 1.6;
    renderCtx.lineCap = "round";
    for (let row = 0; row < 5; row += 1) {
      const y = waterTop + 18 + row * 28;
      const offset = Math.sin(gameState.elapsed * (1.2 + row * 0.2) + row * 1.4) * 14;
      for (let col = 0; col < 3; col += 1) {
        const startX = 668 + col * 92 + offset;
        const clampedStart = Math.max(636, startX);
        const clampedEnd = Math.min(LOGICAL_WIDTH - 12, startX + 36 + row * 6);
        if (clampedEnd > clampedStart) {
          renderCtx.beginPath();
          renderCtx.moveTo(clampedStart, y);
          renderCtx.lineTo(clampedEnd, y);
          renderCtx.stroke();
        }
      }
    }
    renderCtx.restore();
  }

  function drawForegroundTerrain(renderCtx) {
    // Lush coastal headland covering left and center zones, sloping to seawall near x=655
    const turfGrad = renderCtx.createLinearGradient(0, 384, 0, LOGICAL_HEIGHT);
    turfGrad.addColorStop(0, "#2d8d66");
    turfGrad.addColorStop(0.24, "#1e6b54");
    turfGrad.addColorStop(0.6, "#12423d");
    turfGrad.addColorStop(1, "#0a242c");

    renderCtx.fillStyle = turfGrad;
    renderCtx.beginPath();
    renderCtx.moveTo(0, 398);
    renderCtx.quadraticCurveTo(155, 384, 305, 396);
    renderCtx.quadraticCurveTo(475, 390, 628, 394);
    renderCtx.lineTo(664, 422);
    renderCtx.lineTo(664, LOGICAL_HEIGHT);
    renderCtx.lineTo(0, LOGICAL_HEIGHT);
    renderCtx.closePath();
    renderCtx.fill();

    // Soft bright grass edge highlight along ridge
    renderCtx.strokeStyle = "rgba(128, 232, 178, 0.45)";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(0, 398);
    renderCtx.quadraticCurveTo(155, 384, 305, 396);
    renderCtx.quadraticCurveTo(475, 390, 628, 394);
    renderCtx.stroke();

    // Concrete seawall retaining edge meeting the bay
    const wallGrad = renderCtx.createLinearGradient(628, 394, 668, 540);
    wallGrad.addColorStop(0, "#5c7a96");
    wallGrad.addColorStop(0.5, "#3a546e");
    wallGrad.addColorStop(1, "#1e3045");
    renderCtx.fillStyle = wallGrad;
    renderCtx.beginPath();
    renderCtx.moveTo(626, 392);
    renderCtx.lineTo(646, 392);
    renderCtx.lineTo(676, 540);
    renderCtx.lineTo(644, 540);
    renderCtx.closePath();
    renderCtx.fill();

    renderCtx.strokeStyle = "rgba(190, 224, 248, 0.4)";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.moveTo(626, 392);
    renderCtx.lineTo(646, 392);
    renderCtx.lineTo(676, 540);
    renderCtx.stroke();

    // Subtle walkway path connecting Wind Tower -> Ground Station -> Pressure Deck
    renderCtx.fillStyle = "rgba(182, 206, 228, 0.22)";
    renderCtx.beginPath();
    renderCtx.roundRect(190, 412, 456, 10, 4);
    renderCtx.fill();
    renderCtx.strokeStyle = "rgba(120, 215, 245, 0.25)";
    renderCtx.lineWidth = 1;
    renderCtx.stroke();

    // Small foreground grass tufts for organic polish
    const tuftXs = [36, 82, 276, 304, 606];
    renderCtx.strokeStyle = "rgba(92, 208, 152, 0.45)";
    renderCtx.lineWidth = 1.5;
    for (let i = 0; i < tuftXs.length; i += 1) {
      const tx = tuftXs[i];
      const ty = 432 + (i % 2) * 18;
      renderCtx.beginPath();
      renderCtx.moveTo(tx, ty);
      renderCtx.lineTo(tx - 4, ty - 7);
      renderCtx.moveTo(tx, ty);
      renderCtx.lineTo(tx + 1, ty - 9);
      renderCtx.moveTo(tx, ty);
      renderCtx.lineTo(tx + 6, ty - 6);
      renderCtx.stroke();
    }
  }

  function drawZoneLabel(renderCtx, text, centerX, y, accentColor) {
    renderCtx.save();
    renderCtx.font = '600 10px "Cascadia Code", Consolas, monospace';
    const textWidth = renderCtx.measureText(text).width;
    const padX = 10;
    const pillW = textWidth + padX * 2;
    const pillH = 20;
    const pillX = Math.max(12, Math.min(LOGICAL_WIDTH - pillW - 12, centerX - pillW * 0.5));
    const pillY = y - pillH * 0.5;

    renderCtx.fillStyle = "rgba(6, 19, 36, 0.78)";
    renderCtx.strokeStyle = accentColor;
    renderCtx.lineWidth = 1;
    renderCtx.beginPath();
    renderCtx.roundRect(pillX, pillY, pillW, pillH, 999);
    renderCtx.fill();
    renderCtx.stroke();

    renderCtx.fillStyle = "#e6f5ff";
    renderCtx.textAlign = "center";
    renderCtx.textBaseline = "middle";
    renderCtx.fillText(text, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
    renderCtx.restore();
  }

  function drawWindTowerZone(renderCtx) {
    const cx = 154;
    const baseY = 398;

    // Concrete foundation pad
    renderCtx.fillStyle = "rgba(4, 16, 28, 0.35)";
    renderCtx.beginPath();
    renderCtx.ellipse(cx, baseY + 18, 66, 8, 0, 0, Math.PI * 2);
    renderCtx.fill();

    renderCtx.fillStyle = "#6c87a3";
    renderCtx.strokeStyle = "rgba(210, 232, 250, 0.45)";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.roundRect(cx - 52, baseY - 2, 104, 18, [4, 4, 2, 2]);
    renderCtx.fill();
    renderCtx.stroke();

    // Base junction box
    renderCtx.fillStyle = "#22466e";
    renderCtx.beginPath();
    renderCtx.roundRect(cx - 18, baseY - 24, 36, 22, 3);
    renderCtx.fill();
    renderCtx.stroke();
    renderCtx.fillStyle = "#4cc9f0";
    renderCtx.fillRect(cx - 9, baseY - 15, 18, 3);

    // Tapered steel lattice tower legs
    const topY = 152;
    const topHalfW = 7;
    const botHalfW = 30;
    renderCtx.strokeStyle = "#d9e8f6";
    renderCtx.lineWidth = 3;
    renderCtx.beginPath();
    renderCtx.moveTo(cx - botHalfW, baseY - 24);
    renderCtx.lineTo(cx - topHalfW, topY);
    renderCtx.moveTo(cx + botHalfW, baseY - 24);
    renderCtx.lineTo(cx + topHalfW, topY);
    renderCtx.stroke();

    // Red-white aviation stripe segments along the upper legs
    renderCtx.strokeStyle = "#f26b5e";
    renderCtx.lineWidth = 3;
    for (let s = 0; s < 3; s += 1) {
      const t0 = 0.6 + s * 0.14;
      const t1 = t0 + 0.08;
      const y0 = baseY - 24 + (topY - (baseY - 24)) * t0;
      const y1 = baseY - 24 + (topY - (baseY - 24)) * t1;
      const w0 = botHalfW + (topHalfW - botHalfW) * t0;
      const w1 = botHalfW + (topHalfW - botHalfW) * t1;
      renderCtx.beginPath();
      renderCtx.moveTo(cx - w0, y0);
      renderCtx.lineTo(cx - w1, y1);
      renderCtx.moveTo(cx + w0, y0);
      renderCtx.lineTo(cx + w1, y1);
      renderCtx.stroke();
    }

    // Horizontal rungs and X-bracing
    const levels = 6;
    renderCtx.strokeStyle = "rgba(198, 224, 245, 0.65)";
    renderCtx.lineWidth = 1.4;
    for (let i = 0; i < levels; i += 1) {
      const t0 = i / levels;
      const t1 = (i + 1) / levels;
      const y0 = baseY - 24 + (topY - (baseY - 24)) * t0;
      const y1 = baseY - 24 + (topY - (baseY - 24)) * t1;
      const w0 = botHalfW + (topHalfW - botHalfW) * t0;
      const w1 = botHalfW + (topHalfW - botHalfW) * t1;
      renderCtx.beginPath();
      renderCtx.moveTo(cx - w0, y0);
      renderCtx.lineTo(cx + w0, y0);
      renderCtx.moveTo(cx - w0, y0);
      renderCtx.lineTo(cx + w1, y1);
      renderCtx.moveTo(cx + w0, y0);
      renderCtx.lineTo(cx - w1, y1);
      renderCtx.stroke();
    }

    // Mid-tower maintenance catwalk platform
    renderCtx.fillStyle = "#2b4d70";
    renderCtx.strokeStyle = "#8bc8e8";
    renderCtx.lineWidth = 1.25;
    renderCtx.fillRect(cx - 32, 248, 64, 6);
    renderCtx.strokeRect(cx - 32, 248, 64, 6);
    renderCtx.beginPath();
    renderCtx.moveTo(cx - 32, 238);
    renderCtx.lineTo(cx + 32, 238);
    renderCtx.moveTo(cx - 32, 238);
    renderCtx.lineTo(cx - 32, 248);
    renderCtx.moveTo(cx + 32, 238);
    renderCtx.lineTo(cx + 32, 248);
    renderCtx.stroke();

    // Instrument crossbar
    const barY = 178;
    renderCtx.strokeStyle = "#e6f3ff";
    renderCtx.lineWidth = 2.6;
    renderCtx.beginPath();
    renderCtx.moveTo(cx - 46, barY);
    renderCtx.lineTo(cx + 46, barY);
    renderCtx.stroke();

    // Rotating 3-cup anemometer (left arm)
    const anemX = cx - 42;
    const anemY = barY - 12;
    renderCtx.strokeStyle = "#cfe3f7";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(anemX, barY);
    renderCtx.lineTo(anemX, anemY);
    renderCtx.stroke();

    for (let i = 0; i < 3; i += 1) {
      const angle = gameState.anemometerPhase + (i * Math.PI * 2) / 3;
      const cupOffsetX = Math.cos(angle) * 14;
      const cupScale = 0.68 + 0.32 * (Math.sin(angle) * 0.5 + 0.5);
      renderCtx.strokeStyle = "rgba(220, 240, 255, 0.85)";
      renderCtx.lineWidth = 1.5;
      renderCtx.beginPath();
      renderCtx.moveTo(anemX, anemY);
      renderCtx.lineTo(anemX + cupOffsetX, anemY);
      renderCtx.stroke();

      renderCtx.fillStyle = "#4cc9f0";
      renderCtx.beginPath();
      renderCtx.arc(anemX + cupOffsetX, anemY, 3.6 * cupScale, 0, Math.PI * 2);
      renderCtx.fill();
    }

    // Oscillating wind vane (right arm)
    const vaneX = cx + 42;
    const vaneY = barY - 12;
    renderCtx.strokeStyle = "#cfe3f7";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(vaneX, barY);
    renderCtx.lineTo(vaneX, vaneY);
    renderCtx.stroke();

    renderCtx.save();
    renderCtx.translate(vaneX, vaneY);
    renderCtx.rotate(gameState.windAngle);
    renderCtx.strokeStyle = "#f2fbff";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(-14, 0);
    renderCtx.lineTo(14, 0);
    renderCtx.stroke();
    renderCtx.fillStyle = "#34d399";
    renderCtx.beginPath();
    renderCtx.moveTo(17, 0);
    renderCtx.lineTo(9, -4.5);
    renderCtx.lineTo(9, 4.5);
    renderCtx.closePath();
    renderCtx.fill();
    renderCtx.restore();

    // Apex aviation beacon
    const beaconPulse = 0.5 + 0.5 * Math.sin(gameState.elapsed * 3.8);
    renderCtx.fillStyle = `rgba(255, 110, 96, ${(0.35 + beaconPulse * 0.55).toFixed(3)})`;
    renderCtx.beginPath();
    renderCtx.arc(cx, topY - 4, 8, 0, Math.PI * 2);
    renderCtx.fill();
    renderCtx.fillStyle = "#ffd6cf";
    renderCtx.beginPath();
    renderCtx.arc(cx, topY - 4, 3, 0, Math.PI * 2);
    renderCtx.fill();

    // Secondary mast with fluttering windsock
    const sockX = 228;
    const sockTopY = 326;
    renderCtx.strokeStyle = "#d9e8f6";
    renderCtx.lineWidth = 2.5;
    renderCtx.beginPath();
    renderCtx.moveTo(sockX, baseY + 6);
    renderCtx.lineTo(sockX, sockTopY);
    renderCtx.stroke();

    const wave = Math.sin(gameState.elapsed * 5.2) * 3.5;
    const sockLen = 34 + Math.min(10, gameState.windSpeed * 0.25);
    renderCtx.save();
    renderCtx.beginPath();
    renderCtx.moveTo(sockX, sockTopY);
    renderCtx.lineTo(sockX + sockLen, sockTopY + 5 + wave);
    renderCtx.lineTo(sockX + sockLen, sockTopY + 13 + wave);
    renderCtx.lineTo(sockX, sockTopY + 14);
    renderCtx.closePath();
    renderCtx.fillStyle = "#f97316";
    renderCtx.fill();
    renderCtx.strokeStyle = "rgba(255, 255, 255, 0.8)";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(sockX + sockLen * 0.34, sockTopY + 2 + wave * 0.35);
    renderCtx.lineTo(sockX + sockLen * 0.34, sockTopY + 13 + wave * 0.35);
    renderCtx.moveTo(sockX + sockLen * 0.68, sockTopY + 3.5 + wave * 0.7);
    renderCtx.lineTo(sockX + sockLen * 0.68, sockTopY + 13 + wave * 0.7);
    renderCtx.stroke();
    renderCtx.restore();

    drawZoneLabel(renderCtx, ZONES.windTower.label, cx, 434, "rgba(76, 201, 240, 0.65)");
  }

  function drawGroundStationZone(renderCtx) {
    const cx = 476;
    const platX = 332;
    const platY = 384;
    const platW = 288;
    const platH = 34;

    // Ground contact shadow
    renderCtx.fillStyle = "rgba(4, 16, 28, 0.38)";
    renderCtx.beginPath();
    renderCtx.ellipse(cx, platY + platH + 2, 152, 9, 0, 0, Math.PI * 2);
    renderCtx.fill();

    // Raised concrete platform deck
    const deckGrad = renderCtx.createLinearGradient(0, platY, 0, platY + platH);
    deckGrad.addColorStop(0, "#8ba4bd");
    deckGrad.addColorStop(0.28, "#56728f");
    deckGrad.addColorStop(1, "#2f4761");
    renderCtx.fillStyle = deckGrad;
    renderCtx.strokeStyle = "rgba(218, 238, 255, 0.5)";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.roundRect(platX, platY, platW, platH, [6, 6, 3, 3]);
    renderCtx.fill();
    renderCtx.stroke();

    // Safety trim accent bar along deck top
    renderCtx.fillStyle = "#38bdf8";
    renderCtx.fillRect(platX + 10, platY + 6, platW - 20, 4);

    // Subtle yellow hazard corner ticks
    renderCtx.fillStyle = "#facc15";
    renderCtx.fillRect(platX + 10, platY + 6, 18, 4);
    renderCtx.fillRect(platX + platW - 28, platY + 6, 18, 4);

    // Access stairs on left side of platform
    renderCtx.fillStyle = "#48637d";
    renderCtx.fillRect(platX - 16, platY + 12, 16, 22);
    renderCtx.fillRect(platX - 28, platY + 23, 12, 11);

    // Expanding sensor radar pulse emanating from cabin dish
    const pulseX = 446;
    const pulseY = 304;
    const pulseRadius = 18 + gameState.radarPhase * 112;
    const pulseAlpha = (1 - gameState.radarPhase) * 0.42;
    renderCtx.save();
    renderCtx.strokeStyle = `rgba(92, 225, 255, ${pulseAlpha.toFixed(3)})`;
    renderCtx.lineWidth = 1.8;
    renderCtx.beginPath();
    renderCtx.arc(pulseX, pulseY, pulseRadius, -Math.PI * 0.9, -Math.PI * 0.1);
    renderCtx.stroke();
    renderCtx.restore();

    // Main telemetry cabin shelter
    const cabX = 396;
    const cabY = 322;
    const cabW = 104;
    const cabH = 62;
    const cabGrad = renderCtx.createLinearGradient(cabX, cabY, cabX, cabY + cabH);
    cabGrad.addColorStop(0, "#eef6fc");
    cabGrad.addColorStop(1, "#bdd2e3");
    renderCtx.fillStyle = cabGrad;
    renderCtx.strokeStyle = "#5c7a96";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.roundRect(cabX, cabY, cabW, cabH, [5, 5, 0, 0]);
    renderCtx.fill();
    renderCtx.stroke();

    // Tilted solar roof panel
    renderCtx.fillStyle = "#173c66";
    renderCtx.strokeStyle = "#67c8f2";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.moveTo(cabX - 8, cabY + 2);
    renderCtx.lineTo(cabX + cabW + 8, cabY - 10);
    renderCtx.lineTo(cabX + cabW + 10, cabY - 3);
    renderCtx.lineTo(cabX - 6, cabY + 9);
    renderCtx.closePath();
    renderCtx.fill();
    renderCtx.stroke();

    // Telemetry console window with glowing scanline
    renderCtx.fillStyle = "#0e2947";
    renderCtx.beginPath();
    renderCtx.roundRect(cabX + 14, cabY + 18, 44, 24, 3);
    renderCtx.fill();
    renderCtx.strokeStyle = "#4cc9f0";
    renderCtx.lineWidth = 1.2;
    renderCtx.stroke();

    // Live mini waveform inside cabin window
    renderCtx.strokeStyle = "#34d399";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    for (let i = 0; i <= 6; i += 1) {
      const wx = cabX + 18 + i * 6;
      const wy = cabY + 30 + Math.sin(gameState.elapsed * 3.5 + i * 0.9) * 5;
      if (i === 0) {
        renderCtx.moveTo(wx, wy);
      } else {
        renderCtx.lineTo(wx, wy);
      }
    }
    renderCtx.stroke();

    // Cabin door
    renderCtx.fillStyle = "#607c99";
    renderCtx.fillRect(cabX + 68, cabY + 18, 24, 44);
    renderCtx.fillStyle = "#4cc9f0";
    renderCtx.fillRect(cabX + 74, cabY + 24, 12, 10);

    // Roof radar dome / dish
    renderCtx.strokeStyle = "#dcebf7";
    renderCtx.lineWidth = 2.4;
    renderCtx.beginPath();
    renderCtx.moveTo(pulseX, cabY - 3);
    renderCtx.lineTo(pulseX, pulseY + 8);
    renderCtx.stroke();
    renderCtx.fillStyle = "#f4fbff";
    renderCtx.beginPath();
    renderCtx.arc(pulseX, pulseY + 2, 10, Math.PI, 0);
    renderCtx.closePath();
    renderCtx.fill();
    renderCtx.fillStyle = "#4cc9f0";
    renderCtx.beginPath();
    renderCtx.arc(pulseX, pulseY, 3, 0, Math.PI * 2);
    renderCtx.fill();

    // Stevenson screen (louvered temperature shelter) on the right side of the deck
    const stevX = 532;
    const stevY = 342;
    renderCtx.strokeStyle = "#7a93ab";
    renderCtx.lineWidth = 2.5;
    renderCtx.beginPath();
    renderCtx.moveTo(stevX + 8, stevY + 28);
    renderCtx.lineTo(stevX + 8, platY);
    renderCtx.moveTo(stevX + 38, stevY + 28);
    renderCtx.lineTo(stevX + 38, platY);
    renderCtx.stroke();

    renderCtx.fillStyle = "#f1f7fc";
    renderCtx.strokeStyle = "#6b88a4";
    renderCtx.lineWidth = 1.4;
    renderCtx.beginPath();
    renderCtx.roundRect(stevX, stevY, 46, 28, 3);
    renderCtx.fill();
    renderCtx.stroke();
    // Slanted roof overhang
    renderCtx.fillStyle = "#d4e4f2";
    renderCtx.fillRect(stevX - 4, stevY - 5, 54, 6);
    // Louver slats
    renderCtx.strokeStyle = "#7c9ab6";
    renderCtx.lineWidth = 1.4;
    for (let s = 0; s < 3; s += 1) {
      const ly = stevY + 8 + s * 7;
      renderCtx.beginPath();
      renderCtx.moveTo(stevX + 6, ly);
      renderCtx.lineTo(stevX + 40, ly);
      renderCtx.stroke();
    }

    // Rain gauge cylinder on the left side of the deck
    renderCtx.fillStyle = "rgba(130, 212, 245, 0.35)";
    renderCtx.strokeStyle = "#dceeff";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.roundRect(356, 352, 16, 32, 3);
    renderCtx.fill();
    renderCtx.stroke();
    renderCtx.fillStyle = "rgba(56, 189, 248, 0.72)";
    renderCtx.fillRect(358, 368, 12, 14);

    drawZoneLabel(renderCtx, ZONES.groundStation.label, cx, 434, "rgba(52, 211, 153, 0.7)");
  }

  function drawCoastalPressureDeckZone(renderCtx) {
    const deckX = 656;
    const deckY = 386;
    const deckW = 264;
    const deckH = 18;
    const centerX = deckX + deckW * 0.5;

    // Support pilings standing in coastal bay water
    const pilingXs = [682, 748, 816, 886];
    for (let i = 0; i < pilingXs.length; i += 1) {
      const px = pilingXs[i];
      const pileGrad = renderCtx.createLinearGradient(px - 6, deckY, px + 6, deckY);
      pileGrad.addColorStop(0, "#3b2c20");
      pileGrad.addColorStop(0.5, "#6b4f3a");
      pileGrad.addColorStop(1, "#2f2218");
      renderCtx.fillStyle = pileGrad;
      renderCtx.fillRect(px - 6, deckY + deckH, 12, 76);

      // Subtle water ripple ring where piling meets water
      renderCtx.strokeStyle = "rgba(180, 238, 255, 0.45)";
      renderCtx.lineWidth = 1.4;
      renderCtx.beginPath();
      renderCtx.ellipse(px, deckY + deckH + 74, 13, 3.5, 0, 0, Math.PI * 2);
      renderCtx.stroke();
    }

    // Rear guardrail posts and cables
    renderCtx.strokeStyle = "rgba(214, 236, 250, 0.65)";
    renderCtx.lineWidth = 1.4;
    for (let rx = deckX + 16; rx <= deckX + deckW - 14; rx += 46) {
      renderCtx.beginPath();
      renderCtx.moveTo(rx, deckY);
      renderCtx.lineTo(rx, deckY - 26);
      renderCtx.stroke();
    }
    renderCtx.beginPath();
    renderCtx.moveTo(deckX + 16, deckY - 24);
    renderCtx.lineTo(deckX + deckW - 16, deckY - 24);
    renderCtx.moveTo(deckX + 16, deckY - 13);
    renderCtx.lineTo(deckX + deckW - 16, deckY - 13);
    renderCtx.stroke();

    // Coastal pier deck timber/steel plank surface
    const woodGrad = renderCtx.createLinearGradient(0, deckY, 0, deckY + deckH);
    woodGrad.addColorStop(0, "#9b7653");
    woodGrad.addColorStop(0.45, "#745238");
    woodGrad.addColorStop(1, "#4a3222");
    renderCtx.fillStyle = woodGrad;
    renderCtx.strokeStyle = "rgba(255, 224, 186, 0.35)";
    renderCtx.lineWidth = 1.4;
    renderCtx.beginPath();
    renderCtx.roundRect(deckX, deckY, deckW, deckH, [4, 4, 2, 2]);
    renderCtx.fill();
    renderCtx.stroke();

    // Cyan deck edge instrumentation trim strip
    renderCtx.fillStyle = "#38bdf8";
    renderCtx.fillRect(deckX + 8, deckY + 12, deckW - 16, 2.5);

    // Coastal barometric pressure pedestal & dial housing
    const pedX = 788;
    renderCtx.fillStyle = "#1e3a5c";
    renderCtx.strokeStyle = "#8bc8e8";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.roundRect(pedX - 24, deckY - 36, 48, 36, [4, 4, 0, 0]);
    renderCtx.fill();
    renderCtx.stroke();

    // Glowing barometer dial face
    const dialY = deckY - 56;
    renderCtx.fillStyle = "#081c33";
    renderCtx.strokeStyle = "#4cc9f0";
    renderCtx.lineWidth = 2.5;
    renderCtx.beginPath();
    renderCtx.arc(pedX, dialY, 22, 0, Math.PI * 2);
    renderCtx.fill();
    renderCtx.stroke();

    // Barometer scale arc ticks
    renderCtx.strokeStyle = "rgba(180, 232, 255, 0.65)";
    renderCtx.lineWidth = 1.4;
    for (let t = 0; t <= 6; t += 1) {
      const a = Math.PI * 0.8 + (t / 6) * Math.PI * 1.4;
      renderCtx.beginPath();
      renderCtx.moveTo(pedX + Math.cos(a) * 14, dialY + Math.sin(a) * 14);
      renderCtx.lineTo(pedX + Math.cos(a) * 18, dialY + Math.sin(a) * 18);
      renderCtx.stroke();
    }

    // Animated barometer needle responding to target pressure
    const pressureHpa = gameState.targetWeather ? gameState.targetWeather.pressureHpa : 1013;
    const pressureNorm = Math.max(0, Math.min(1, (pressureHpa - 980) / 50));
    const needleAngle =
      Math.PI * 0.8 + pressureNorm * Math.PI * 1.4 + Math.sin(gameState.elapsed * 1.5) * 0.08;
    renderCtx.strokeStyle = "#fbbf24";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(pedX, dialY);
    renderCtx.lineTo(pedX + Math.cos(needleAngle) * 14, dialY + Math.sin(needleAngle) * 14);
    renderCtx.stroke();
    renderCtx.fillStyle = "#e6f5ff";
    renderCtx.beginPath();
    renderCtx.arc(pedX, dialY, 2.8, 0, Math.PI * 2);
    renderCtx.fill();

    // Small coastal weather mast on far right end of deck
    renderCtx.strokeStyle = "#dcebf7";
    renderCtx.lineWidth = 2;
    renderCtx.beginPath();
    renderCtx.moveTo(884, deckY);
    renderCtx.lineTo(884, deckY - 62);
    renderCtx.stroke();
    const sensorGlow = 0.55 + 0.45 * Math.sin(gameState.elapsed * 2.6 + 1.2);
    renderCtx.fillStyle = `rgba(251, 191, 36, ${sensorGlow.toFixed(3)})`;
    renderCtx.beginPath();
    renderCtx.arc(884, deckY - 64, 4, 0, Math.PI * 2);
    renderCtx.fill();

    // Bobbing sea-pressure buoy in water just below deck right side
    const buoyX = 918;
    const buoyY = 442 + Math.sin(gameState.elapsed * 2.1) * 3.5;
    renderCtx.fillStyle = "#ef4444";
    renderCtx.beginPath();
    renderCtx.ellipse(buoyX, buoyY, 10, 6, 0, 0, Math.PI * 2);
    renderCtx.fill();
    renderCtx.fillStyle = "#fef08a";
    renderCtx.fillRect(buoyX - 1.5, buoyY - 12, 3, 9);
    renderCtx.strokeStyle = "rgba(190, 240, 255, 0.55)";
    renderCtx.lineWidth = 1.2;
    renderCtx.beginPath();
    renderCtx.ellipse(buoyX, buoyY + 4, 15, 3, 0, 0, Math.PI * 2);
    renderCtx.stroke();

    drawZoneLabel(renderCtx, ZONES.pressureDeck.label, centerX, 434, "rgba(251, 191, 36, 0.7)");
  }

  function drawStars() {
    ctx.save();
    const { stars } = gameState.entities;
    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      if (star.y > 190) {
        continue;
      }
      const twinkle = 0.14 + 0.22 * (0.5 + 0.5 * Math.sin(gameState.elapsed * 1.3 + star.phase));
      ctx.fillStyle = `rgba(235, 248, 255, ${twinkle.toFixed(3)})`;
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
      grad.addColorStop(0, "rgba(220, 246, 255, 0)");
      grad.addColorStop(1, `rgba(220, 246, 255, ${(streak.alpha * 1.6).toFixed(3)})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(streak.x - streak.length, streak.y);
      ctx.lineTo(streak.x, streak.y);
      ctx.stroke();
    }
    ctx.restore();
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
    ctx.fillText(`WIND ${gameState.windSpeed.toFixed(1)} KM/H · DPR ${viewport.dpr.toFixed(2)}x`, LOGICAL_WIDTH - 40, 86);

    // Compact status labels tucked cleanly in the outer dock corners (clear of the 3 sensors)
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(170, 204, 236, 0.78)";
    ctx.font = '600 10px "Cascadia Code", Consolas, monospace';
    const sensorLabel = gameState.deployedSensor ? "DEPLOYED" : "DOCKED";
    ctx.fillText(`LOGICAL ${LOGICAL_WIDTH}×${LOGICAL_HEIGHT}`, 42, 485);
    ctx.fillStyle = "rgba(142, 169, 204, 0.68)";
    ctx.fillText(`SENSOR: ${sensorLabel}`, 42, 501);

    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(170, 204, 236, 0.78)";
    ctx.fillText(`FRAME ${String(gameState.frameCount).padStart(6, "0")}`, LOGICAL_WIDTH - 42, 485);
    ctx.fillStyle = "rgba(142, 169, 204, 0.68)";
    ctx.fillText(`DT ${(gameState.dt * 1000).toFixed(1)}MS`, LOGICAL_WIDTH - 42, 501);

    ctx.restore();
  }

  function drawMountingSlots(renderCtx) {
    const pulse = 0.5 + 0.5 * Math.sin(gameState.elapsed * 3.0);

    for (let i = 0; i < mountingSlots.length; i += 1) {
      const slot = mountingSlots[i];
      const isOccupied = Boolean(slot.occupiedBy);
      const isSnapCandidate =
        !isOccupied &&
        gameState.draggedSensor &&
        gameState.draggedSensor.type === slot.id &&
        checkSlotCollision(gameState.draggedSensor, slot).collides;
      const labelY = typeof slot.labelY === "number" ? slot.labelY : slot.y - slot.radius - 16;

      renderCtx.save();

      // Soft translucent interior wash so the target reads immediately
      const fillGrad = renderCtx.createRadialGradient(
        slot.x,
        slot.y,
        4,
        slot.x,
        slot.y,
        slot.radius
      );
      fillGrad.addColorStop(
        0,
        isOccupied
          ? "rgba(52, 211, 153, 0.22)"
          : isSnapCandidate
          ? "rgba(255, 255, 255, 0.24)"
          : "rgba(6, 20, 38, 0.22)"
      );
      fillGrad.addColorStop(1, isOccupied ? "rgba(52, 211, 153, 0.08)" : slot.glow);
      renderCtx.fillStyle = fillGrad;
      renderCtx.beginPath();
      renderCtx.arc(slot.x, slot.y, slot.radius, 0, Math.PI * 2);
      renderCtx.fill();

      // Vibrant outer color glow ring (brightens when matching sensor is inside snap radius)
      renderCtx.strokeStyle = isOccupied ? "#34d399" : isSnapCandidate ? "#ffffff" : slot.color;
      renderCtx.lineWidth = isOccupied ? 2.6 : isSnapCandidate ? 3.2 : 2.2;
      renderCtx.globalAlpha = isOccupied ? 0.92 : isSnapCandidate ? 0.96 : 0.45 + pulse * 0.35;
      renderCtx.beginPath();
      renderCtx.arc(
        slot.x,
        slot.y,
        slot.radius + 4 + (isOccupied ? 0 : isSnapCandidate ? 3 : pulse * 2),
        0,
        Math.PI * 2
      );
      renderCtx.stroke();
      renderCtx.globalAlpha = 1;

      // Rotating dashed circular outline at exact slot radius (38)
      renderCtx.strokeStyle = isOccupied ? "#6ee7b7" : slot.color;
      renderCtx.lineWidth = 2.5;
      renderCtx.lineCap = "round";
      renderCtx.setLineDash([8, 6]);
      renderCtx.lineDashOffset = isOccupied ? 0 : -gameState.elapsed * 18;
      renderCtx.beginPath();
      renderCtx.arc(slot.x, slot.y, slot.radius, 0, Math.PI * 2);
      renderCtx.stroke();
      renderCtx.setLineDash([]);

      // Precision mounting ticks (N / E / S / W)
      renderCtx.strokeStyle = "rgba(240, 250, 255, 0.78)";
      renderCtx.lineWidth = 1.6;
      renderCtx.beginPath();
      for (let t = 0; t < 4; t += 1) {
        const angle = (t * Math.PI) / 2;
        const innerR = slot.radius - 6;
        const outerR = slot.radius + 2;
        renderCtx.moveTo(slot.x + Math.cos(angle) * innerR, slot.y + Math.sin(angle) * innerR);
        renderCtx.lineTo(slot.x + Math.cos(angle) * outerR, slot.y + Math.sin(angle) * outerR);
      }
      renderCtx.stroke();

      // Clear high-contrast pill label identifying which sensor belongs here.
      // When occupied and its label sits above the ring, hide the static label so
      // the live telemetry badge above the deployed sensor never overlaps it.
      const hideForTelemetryBadge = isOccupied && labelY < slot.y;
      if (!hideForTelemetryBadge) {
        renderCtx.font = '700 10.5px "Cascadia Code", Consolas, monospace';
        const textWidth = renderCtx.measureText(slot.label).width;
        const pillW = textWidth + 16;
        const pillH = 19;
        const pillX = Math.max(8, Math.min(LOGICAL_WIDTH - pillW - 8, slot.x - pillW * 0.5));
        const pillY = Math.max(8, Math.min(LOGICAL_HEIGHT - pillH - 8, labelY - pillH * 0.5));

        renderCtx.fillStyle = "rgba(5, 16, 32, 0.88)";
        renderCtx.strokeStyle = isOccupied ? "#34d399" : slot.color;
        renderCtx.lineWidth = 1.4;
        renderCtx.beginPath();
        renderCtx.roundRect(pillX, pillY, pillW, pillH, 999);
        renderCtx.fill();
        renderCtx.stroke();

        renderCtx.fillStyle = isOccupied ? "#a7f3d0" : "#f4fbff";
        renderCtx.textAlign = "center";
        renderCtx.textBaseline = "middle";
        renderCtx.fillText(slot.label, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
      }

      renderCtx.restore();
    }
  }

  function drawSensorDock(renderCtx) {
    const { x: dockX, y: dockY, width: dockW, height: dockH } = DOCK_RECT;

    renderCtx.save();

    // Translucent frosted bottom dock strip from y=450 to y=530
    const dockGrad = renderCtx.createLinearGradient(0, dockY, 0, dockY + dockH);
    dockGrad.addColorStop(0, "rgba(12, 30, 56, 0.72)");
    dockGrad.addColorStop(1, "rgba(4, 13, 28, 0.86)");
    renderCtx.fillStyle = dockGrad;
    renderCtx.strokeStyle = "rgba(114, 186, 250, 0.34)";
    renderCtx.lineWidth = 1.5;
    renderCtx.beginPath();
    renderCtx.roundRect(dockX, dockY, dockW, dockH, 16);
    renderCtx.fill();
    renderCtx.stroke();

    // Subtle top specular highlight edge
    renderCtx.strokeStyle = "rgba(210, 240, 255, 0.16)";
    renderCtx.lineWidth = 1;
    renderCtx.beginPath();
    renderCtx.moveTo(dockX + 20, dockY + 1.5);
    renderCtx.lineTo(dockX + dockW - 20, dockY + 1.5);
    renderCtx.stroke();

    // Subtle bay dividers separating the three evenly spaced sensor positions
    renderCtx.strokeStyle = "rgba(120, 178, 236, 0.16)";
    renderCtx.lineWidth = 1;
    renderCtx.beginPath();
    renderCtx.moveTo(360, dockY + 14);
    renderCtx.lineTo(360, dockY + dockH - 14);
    renderCtx.moveTo(600, dockY + 14);
    renderCtx.lineTo(600, dockY + dockH - 14);
    renderCtx.stroke();

    // Home cradles & labels for each sensor slot in the dock
    const { sensors } = gameState.entities;
    for (let i = 0; i < sensors.length; i += 1) {
      const sensor = sensors[i];
      const isHovered = sensor.hovered && !sensor.deployed;

      renderCtx.strokeStyle = isHovered
        ? "rgba(255, 255, 255, 0.45)"
        : "rgba(160, 200, 240, 0.22)";
      renderCtx.lineWidth = 1.3;
      renderCtx.setLineDash([4, 4]);
      renderCtx.beginPath();
      renderCtx.arc(sensor.homeX, sensor.homeY, sensor.radius - 1, 0, Math.PI * 2);
      renderCtx.stroke();
      renderCtx.setLineDash([]);

      // Subtle caption centered under each sensor inside the dock strip
      renderCtx.font = '600 9.5px "Cascadia Code", Consolas, monospace';
      renderCtx.textAlign = "center";
      renderCtx.textBaseline = "middle";
      renderCtx.fillStyle = isHovered ? "#ffffff" : "rgba(205, 226, 248, 0.78)";
      renderCtx.fillText(
        `${sensor.name.toUpperCase()} (${sensor.type})`,
        sensor.homeX,
        dockY + dockH - 10
      );
    }

    renderCtx.restore();
  }

  function drawSensors(renderCtx) {
    const { sensors } = gameState.entities;
    // Draw hovered or actively dragged sensor last so it stays cleanly above siblings
    let topSensor = null;
    for (let i = 0; i < sensors.length; i += 1) {
      const sensor = sensors[i];
      if (sensor === gameState.draggedSensor || (!gameState.draggedSensor && sensor.hovered)) {
        topSensor = sensor;
        continue;
      }
      sensor.draw(renderCtx);
    }
    if (topSensor) {
      topSensor.draw(renderCtx);
    }
  }

  function formatSensorReading(sensor) {
    if (sensor.type === "WIND") {
      return `${Math.round(sensor.value)} km/h`;
    }
    if (sensor.type === "TEMP") {
      return `${Math.round(sensor.value)}°C`;
    }
    return `${Math.round(sensor.value)} hPa`;
  }

  /**
   * Renders a compact, high-contrast rounded telemetry badge directly above
   * every deployed sensor in its mounting slot, showing live reading, unit,
   * and directional trend arrow without overlapping other slots or the HUD.
   */
  function drawTelemetryReadouts(renderCtx) {
    const minSafeX = 24;
    const maxSafeX = LOGICAL_WIDTH - 24;
    const minSafeY = 94; // Clear below top canvas HUD titles/readouts
    const maxSafeY = 424; // Clear above zone labels and y=450 dock strip

    for (let i = 0; i < mountingSlots.length; i += 1) {
      const slot = mountingSlots[i];
      const sensor = slot.occupiedBy;
      if (!sensor || !sensor.deployed) {
        continue;
      }

      const valueText = formatSensorReading(sensor);
      const arrow =
        sensor.trend === "rising" ? "↑" : sensor.trend === "falling" ? "↓" : "→";
      const arrowColor =
        sensor.trend === "rising"
          ? "#34d399"
          : sensor.trend === "falling"
          ? "#f87171"
          : "#93c5fd";

      renderCtx.save();
      renderCtx.font = '700 11px "Cascadia Code", Consolas, monospace';
      const valueW = renderCtx.measureText(valueText).width;
      renderCtx.font = '700 12px "Segoe UI", system-ui, sans-serif';
      const arrowW = renderCtx.measureText(arrow).width;

      const gap = 6;
      const padX = 10;
      const badgeW = Math.ceil(padX * 2 + valueW + gap + arrowW);
      const badgeH = 24;

      const badgeX = Math.max(
        minSafeX,
        Math.min(maxSafeX - badgeW, Math.round(slot.x - badgeW * 0.5))
      );
      const idealBottomY = slot.y - slot.radius - 10;
      const badgeY = Math.max(
        minSafeY,
        Math.min(maxSafeY - badgeH, Math.round(idealBottomY - badgeH))
      );

      // Subtle elevation shadow for crisp readability over bright sky or hills
      renderCtx.save();
      renderCtx.shadowColor = "rgba(2, 8, 20, 0.72)";
      renderCtx.shadowBlur = 10;
      renderCtx.shadowOffsetY = 2;

      renderCtx.fillStyle = "rgba(4, 13, 28, 0.94)";
      renderCtx.strokeStyle = sensor.color;
      renderCtx.lineWidth = 1.6;
      renderCtx.beginPath();
      renderCtx.roundRect(badgeX, badgeY, badgeW, badgeH, 8);
      renderCtx.fill();
      renderCtx.stroke();
      renderCtx.restore();

      // Tiny downward pointer caret anchoring the badge to the slot beneath it
      const caretX = Math.max(badgeX + 10, Math.min(badgeX + badgeW - 10, slot.x));
      const caretBaseY = badgeY + badgeH;
      renderCtx.fillStyle = sensor.color;
      renderCtx.beginPath();
      renderCtx.moveTo(caretX - 5, caretBaseY - 0.5);
      renderCtx.lineTo(caretX + 5, caretBaseY - 0.5);
      renderCtx.lineTo(caretX, caretBaseY + 5);
      renderCtx.closePath();
      renderCtx.fill();

      // High-contrast reading + unit
      renderCtx.textBaseline = "middle";
      const textY = badgeY + badgeH * 0.5 + 0.5;
      renderCtx.textAlign = "left";
      renderCtx.font = '700 11px "Cascadia Code", Consolas, monospace';
      renderCtx.fillStyle = "#f8fbff";
      renderCtx.fillText(valueText, badgeX + padX, textY);

      // Directional trend arrow
      renderCtx.font = '700 12px "Segoe UI", system-ui, sans-serif';
      renderCtx.fillStyle = arrowColor;
      renderCtx.fillText(arrow, badgeX + padX + valueW + gap, textY);

      renderCtx.restore();
    }
  }

  function render() {
    drawBackground(ctx);
    drawStars();
    drawWindStreaks();
    drawMountingSlots(ctx);
    drawSensorDock(ctx);
    drawSensors(ctx);
    drawTelemetryReadouts(ctx);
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

  /**
   * Converts pointer client coordinates into the 960x540 logical Canvas coordinate space,
   * accounting for responsive CSS scaling.
   */
  function getCanvasPos(e) {
    const rect = canvas.getBoundingClientRect();
    const width = rect.width || 1;
    const height = rect.height || 1;
    return {
      x: ((e.clientX - rect.left) / width) * LOGICAL_WIDTH,
      y: ((e.clientY - rect.top) / height) * LOGICAL_HEIGHT,
    };
  }

  function clampSensorToCanvas(sensor, x, y) {
    const minX = sensor.radius;
    const maxX = LOGICAL_WIDTH - sensor.radius;
    const minY = sensor.radius;
    const maxY = LOGICAL_HEIGHT - sensor.radius;
    sensor.x = Math.max(minX, Math.min(maxX, x));
    sensor.y = Math.max(minY, Math.min(maxY, y));
  }

  function isPlayState() {
    return (
      gameState.status === GameStates.LEVEL_1 ||
      gameState.status === GameStates.LEVEL_2
    );
  }

  function updateHoveredSensor(px, py) {
    const { sensors } = gameState.entities;
    let found = null;
    for (let i = sensors.length - 1; i >= 0; i -= 1) {
      if (sensors[i].containsPoint(px, py, 3)) {
        found = sensors[i];
        break;
      }
    }

    for (let i = 0; i < sensors.length; i += 1) {
      sensors[i].hovered = sensors[i] === found;
    }

    gameState.hoveredSensor = found;
    if (canvas && canvas.style) {
      if (found && !found.deployed && isPlayState()) {
        canvas.style.cursor = "grab";
      } else if (found) {
        canvas.style.cursor = "pointer";
      } else {
        canvas.style.cursor = "default";
      }
    }
  }

  function checkSlotCollision(sensor, slot) {
    const dx = sensor.x - slot.x;
    const dy = sensor.y - slot.y;
    const distance = Math.hypot(dx, dy);
    return {
      distance,
      collides: distance < sensor.radius + slot.radius,
    };
  }

  function findMatchingSlot(sensor) {
    let bestSlot = null;
    let bestDistance = Infinity;
    for (let i = 0; i < mountingSlots.length; i += 1) {
      const slot = mountingSlots[i];
      if (slot.occupiedBy || slot.id !== sensor.type) {
        continue;
      }
      const { distance, collides } = checkSlotCollision(sensor, slot);
      if (collides && distance < bestDistance) {
        bestDistance = distance;
        bestSlot = slot;
      }
    }
    return bestSlot;
  }

  function handlePointerDown(event) {
    if (!isPlayState()) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    if (gameState.draggedSensor) {
      return;
    }

    const pos = getCanvasPos(event);
    gameState.pointer.x = pos.x;
    gameState.pointer.y = pos.y;
    gameState.pointer.inside = true;

    const { sensors } = gameState.entities;
    let picked = null;
    for (let i = sensors.length - 1; i >= 0; i -= 1) {
      const candidate = sensors[i];
      if (!candidate.deployed && candidate.containsPoint(pos.x, pos.y, 6)) {
        picked = candidate;
        break;
      }
    }

    if (!picked) {
      return;
    }

    if (typeof event.preventDefault === "function") {
      event.preventDefault();
    }

    picked.returning = false;
    gameState.draggedSensor = picked;
    gameState.activePointerId = event.pointerId;
    gameState.dragOffsetX = picked.x - pos.x;
    gameState.dragOffsetY = picked.y - pos.y;

    for (let i = 0; i < sensors.length; i += 1) {
      sensors[i].hovered = sensors[i] === picked;
    }
    gameState.hoveredSensor = picked;

    if (canvas && canvas.style) {
      canvas.style.cursor = "grabbing";
    }
    if (typeof canvas.setPointerCapture === "function" && event.pointerId !== undefined) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture errors on synthetic or unsupported pointers
      }
    }
  }

  function handlePointerMove(event) {
    const pos = getCanvasPos(event);
    gameState.pointer.x = pos.x;
    gameState.pointer.y = pos.y;
    gameState.pointer.inside = true;

    if (
      gameState.draggedSensor &&
      (gameState.activePointerId === null ||
        event.pointerId === undefined ||
        event.pointerId === gameState.activePointerId)
    ) {
      if (typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      clampSensorToCanvas(
        gameState.draggedSensor,
        pos.x + gameState.dragOffsetX,
        pos.y + gameState.dragOffsetY
      );
      if (canvas && canvas.style) {
        canvas.style.cursor = "grabbing";
      }
      return;
    }

    updateHoveredSensor(pos.x, pos.y);
  }

  function handlePointerUp(event) {
    if (!gameState.draggedSensor) {
      return;
    }
    if (
      gameState.activePointerId !== null &&
      event.pointerId !== undefined &&
      event.pointerId !== gameState.activePointerId
    ) {
      return;
    }

    const pos = getCanvasPos(event);
    gameState.pointer.x = pos.x;
    gameState.pointer.y = pos.y;

    const droppedSensor = gameState.draggedSensor;
    const isCancelled = event.type === "pointercancel";

    clampSensorToCanvas(
      droppedSensor,
      pos.x + gameState.dragOffsetX,
      pos.y + gameState.dragOffsetY
    );

    if (
      typeof canvas.releasePointerCapture === "function" &&
      event.pointerId !== undefined
    ) {
      try {
        if (
          typeof canvas.hasPointerCapture !== "function" ||
          canvas.hasPointerCapture(event.pointerId)
        ) {
          canvas.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors on synthetic or already-released pointers
      }
    }

    gameState.draggedSensor = null;
    gameState.activePointerId = null;
    gameState.dragOffsetX = 0;
    gameState.dragOffsetY = 0;

    // Circular collision check against mountingSlots on release
    const matchedSlot = isCancelled ? null : findMatchingSlot(droppedSensor);
    if (matchedSlot) {
      // Snap cleanly into slot center and mark both sensor and slot as occupied
      droppedSensor.x = matchedSlot.x;
      droppedSensor.y = matchedSlot.y;
      droppedSensor.deployed = true;
      droppedSensor.returning = false;
      droppedSensor.slotId = matchedSlot.id;
      matchedSlot.occupiedBy = droppedSensor;
      gameState.deployedSensor = droppedSensor;
      updateDomReadout();
    } else {
      // Smoothly return sensor to its home dock coordinates
      droppedSensor.deployed = false;
      droppedSensor.slotId = null;
      droppedSensor.returning = true;
    }

    updateHoveredSensor(pos.x, pos.y);
  }

  function handlePointerLeave() {
    if (gameState.draggedSensor) {
      return;
    }
    gameState.pointer.inside = false;
    gameState.pointer.x = -1;
    gameState.pointer.y = -1;
    const { sensors } = gameState.entities;
    for (let i = 0; i < sensors.length; i += 1) {
      sensors[i].hovered = false;
    }
    gameState.hoveredSensor = null;
    if (canvas && canvas.style) {
      canvas.style.cursor = "default";
    }
  }

  function submitForecast() {
    if (!isPlayState() || roundResolved || !areAllSensorsDeployed()) {
      return { ok: false, reason: "not-ready" };
    }
    if (!gameState.selectedForecast) {
      showForecastFeedback("Select Sunny, Windy, Rainy, or Stormy first.", "info", 2600);
      return { ok: false, reason: "no-selection" };
    }

    const targetCondition = gameState.targetWeather.condition;
    const isCorrect = gameState.selectedForecast === targetCondition;

    if (isCorrect) {
      roundResolved = true;
      const timeBonus =
        gameState.status === GameStates.LEVEL_2
          ? Math.max(0, Math.ceil(gameState.timer)) * LEVEL_2_TIME_BONUS_PER_SECOND
          : 0;
      const earned = CORRECT_FORECAST_POINTS + timeBonus;
      gameState.score += earned;

      if (gameState.status === GameStates.LEVEL_1) {
        showForecastFeedback(
          `Accurate forecast (${gameState.targetWeather.label})! +${CORRECT_FORECAST_POINTS} pts — advancing to Level 2.`,
          "correct",
          1500
        );
        updateDomReadout();
        advanceLevelTimeoutId = setTimeout(() => {
          advanceLevelTimeoutId = null;
          if (gameState.status === GameStates.LEVEL_1) {
            resetLevel(2);
          }
        }, 1400);
      } else {
        const bonusText = timeBonus > 0 ? ` (+${timeBonus} time bonus)` : "";
        const msg = `Forecast confirmed: ${gameState.targetWeather.label}! +${CORRECT_FORECAST_POINTS} pts${bonusText}.`;
        showForecastFeedback(msg, "correct", 2500);
        if (winSummaryEl) {
          winSummaryEl.textContent = msg;
        }
        gameState.status = GameStates.WIN;
        updateDomReadout();
      }

      return { ok: true, correct: true, earned, timeBonus };
    }

    // Wrong guess: deduct 1 attempt and show a short data-interpretation hint
    gameState.attemptsLeft = Math.max(0, gameState.attemptsLeft - 1);
    const hint =
      WEATHER_HINTS[targetCondition] ||
      "Compare wind speed, temperature, and pressure trends closely.";

    if (gameState.attemptsLeft <= 0) {
      roundResolved = true;
      hideForecastFeedback();
      if (loseSummaryEl) {
        loseSummaryEl.textContent = `Out of attempts. Hint: ${hint}`;
      }
      gameState.status = GameStates.LOSE;
      updateDomReadout();
      return { ok: true, correct: false, lost: true, hint, attemptsLeft: 0 };
    }

    const attemptsWord = gameState.attemptsLeft === 1 ? "attempt" : "attempts";
    showForecastFeedback(
      `Not quite — ${hint} (${gameState.attemptsLeft} ${attemptsWord} left)`,
      "hint",
      4500
    );
    updateDomReadout();
    return {
      ok: true,
      correct: false,
      lost: false,
      hint,
      attemptsLeft: gameState.attemptsLeft,
    };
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

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("pointercancel", handlePointerUp);
    canvas.addEventListener("pointerleave", handlePointerLeave);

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

    for (let i = 0; i < weatherChoiceBtns.length; i += 1) {
      const btn = weatherChoiceBtns[i];
      btn.addEventListener("click", () => {
        if (!isPlayState()) {
          return;
        }
        const weatherKey = btn.dataset ? btn.dataset.weather : btn.getAttribute("data-weather");
        if (weatherKey && WEATHER_PATTERNS[weatherKey]) {
          gameState.selectedForecast = weatherKey;
          syncPredictionPanel();
        }
      });
    }

    if (submitForecastBtn) {
      submitForecastBtn.addEventListener("click", () => {
        submitForecast();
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
    ZONES,
    DOCK_RECT,
    WEATHER_PATTERNS,
    SENSOR_CONFIGS,
    Sensor,
    mountingSlots,
    gameState,
    resetLevel,
    pickTargetWeather,
    drawBackground,
    drawMountingSlots,
    drawSensorDock,
    drawTelemetryReadouts,
    getCanvasPos,
    checkSlotCollision,
    areAllSensorsDeployed,
    submitForecast,
    setState(nextState) {
      if (Object.values(GameStates).includes(nextState)) {
        gameState.status = nextState;
        updateDomReadout();
      }
    },
  });

  init();
})();
