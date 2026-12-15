(function () {
  "use strict";

  // =========================================================
  // 1. DYNAMIC CALENDAR AND TASK STATE
  // =========================================================

  const now = new Date();
  const YEAR = now.getFullYear();

  const TODAY_KEY = `${YEAR}-${String(now.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(now.getDate()).padStart(2, "0")}`;

  const MONTHS = [
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "MAY",
    "JUN",
    "JUL",
    "AUG",
    "SEP",
    "OCT",
    "NOV",
    "DEC"
  ];

  const MONTH_FULL = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December"
  ];

  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const STORAGE_KEY = `orbital_scifi_calendar_tasks_${YEAR}_v2`;

  const DAYS_IN_YEAR = Math.round(
    (new Date(YEAR + 1, 0, 1) - new Date(YEAR, 0, 1)) / 86400000
  );

  const days = [];
  const dayIndexByKey = new Map();

  function getISOWeek(date) {
    const d = new Date(
      Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
    );

    const dayNum = d.getUTCDay() || 7;

    d.setUTCDate(d.getUTCDate() + 4 - dayNum);

    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));

    return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  }

  for (let i = 0; i < DAYS_IN_YEAR; i++) {
    const dt = new Date(YEAR, 0, 1 + i);

    const month = dt.getMonth();
    const day = dt.getDate();
    const weekdayIndex = dt.getDay();

    const key = `${YEAR}-${String(month + 1).padStart(2, "0")}-${String(
      day
    ).padStart(2, "0")}`;

    const calendarWeek = getISOWeek(dt);

    const entry = {
      index: i,
      key,
      month,
      monthShort: MONTHS[month],
      day,
      dayPad: String(day).padStart(2, "0"),
      weekday: WEEKDAYS[weekdayIndex],
      isMonday: weekdayIndex === 1,
      cw: `CW${String(calendarWeek).padStart(2, "0")}`,
      angle: (i / DAYS_IN_YEAR) * Math.PI * 2
    };

    days.push(entry);
    dayIndexByKey.set(key, i);
  }

  // =========================================================
  // DEFAULT TASKS
  // =========================================================

  const DEFAULT_TASKS = {};

  function createDefaultTasks() {
    const todayIndex = dayIndexByKey.get(TODAY_KEY);

    if (todayIndex === undefined) {
      return;
    }

    DEFAULT_TASKS[TODAY_KEY] = [
      {
        id: "default_today_1",
        title: "Review today’s orbital priorities",
        time: "09:30",
        cat: "milestone",
        ring: 2,
        done: false
      },
      {
        id: "default_today_2",
        title: "Sync with the architecture team",
        time: "15:00",
        cat: "event",
        ring: 5,
        done: false
      },
      {
        id: "default_today_3",
        title: "Calibrate the interface",
        time: "19:00",
        cat: "task",
        ring: 7,
        done: true
      }
    ];

    const nextTaskIndex = Math.min(todayIndex + 2, DAYS_IN_YEAR - 1);

    const nextTaskDay = days[nextTaskIndex];

    if (nextTaskDay && nextTaskDay.key !== TODAY_KEY) {
      DEFAULT_TASKS[nextTaskDay.key] = [
        {
          id: "default_future_1",
          title: "Prototype design sprint",
          time: "10:00",
          cat: "milestone",
          ring: 1,
          done: false
        }
      ];
    }
  }

  createDefaultTasks();

  function loadTasks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);

      if (raw) {
        const parsed = JSON.parse(raw);

        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (error) {
      console.warn("Unable to load saved tasks:", error);
    }

    return JSON.parse(JSON.stringify(DEFAULT_TASKS));
  }

  function saveTasks() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.tasks));
    } catch (error) {
      console.warn("Unable to save tasks:", error);
    }
  }

  const state = {
    selectedKey: TODAY_KEY,
    hoveredKey: null,
    filter: "all",
    newCat: "milestone",
    tasks: loadTasks(),

    optics: {
      tiltDeg: 54,
      blur: 1.15,
      focusY: 0.5,
      shimmer: 1,
      drift: false
    }
  };

  // =========================================================
  // 2. HIGH-DPI RADIAL DIAL
  // =========================================================

  const TEX_SIZE = 4096;
  const HALF = TEX_SIZE / 2;

  const dialCanvas = document.createElement("canvas");

  dialCanvas.width = TEX_SIZE;
  dialCanvas.height = TEX_SIZE;

  const ctx = dialCanvas.getContext("2d");

  const CAT_COLORS = {
    milestone: "#e06c9f",
    event: "#e89b3c",
    task: "#7dd3fc"
  };

  function truncateCanvasText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) {
      return text;
    }

    let shortened = text;

    while (
      shortened.length > 1 &&
      ctx.measureText(shortened + "…").width > maxWidth
    ) {
      shortened = shortened.slice(0, -1);
    }

    return shortened.trimEnd() + "…";
  }

  function drawTodayIndicator(radius, selected) {
    ctx.beginPath();
    ctx.arc(radius + 14, 0, 25, 0, Math.PI * 2);

    ctx.fillStyle = selected
      ? "rgba(232, 155, 60, 0.18)"
      : "rgba(224, 108, 159, 0.16)";

    ctx.fill();

    ctx.strokeStyle = selected ? "#e89b3c" : "#e06c9f";

    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  function drawDialTexture() {
    ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);

    ctx.fillStyle = "#07080b";

    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const bgGrad = ctx.createRadialGradient(
      HALF,
      HALF,
      HALF * 0.1,
      HALF,
      HALF,
      HALF * 0.98
    );

    bgGrad.addColorStop(0, "#0a0c10");
    bgGrad.addColorStop(0.62, "#06070a");
    bgGrad.addColorStop(1, "#030406");

    ctx.fillStyle = bgGrad;

    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const innerStart = HALF * 0.22;
    const innerStep = HALF * 0.036;
    const ringRadii = [];

    for (let ring = 0; ring < 8; ring++) {
      const radius = innerStart + ring * innerStep;

      ringRadii.push(radius);

      ctx.save();
      ctx.beginPath();

      ctx.arc(HALF, HALF, radius, 0, Math.PI * 2);

      ctx.setLineDash([3, 7]);

      ctx.strokeStyle =
        ring % 2 === 0 ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.075)";

      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    const rMonth = HALF * 0.525;
    const rCW = HALF * 0.558;
    const rDateNum = HALF * 0.592;
    const rDateDay = HALF * 0.616;
    const rEventStart = HALF * 0.655;

    ctx.beginPath();

    ctx.arc(HALF, HALF, HALF * 0.58, 0, Math.PI * 2);

    ctx.strokeStyle = "rgba(255,255,255,0.07)";

    ctx.lineWidth = 1.2;
    ctx.stroke();

    const selectedDayIndex = dayIndexByKey.get(state.selectedKey);

    const activeMonth =
      selectedDayIndex !== undefined
        ? days[selectedDayIndex].month
        : now.getMonth();

    for (let i = 0; i < days.length; i++) {
      const dayData = days[i];
      const theta = dayData.angle;

      const isSelected = dayData.key === state.selectedKey;

      const isToday = dayData.key === TODAY_KEY;

      const isHovered = dayData.key === state.hoveredKey;

      const dayTasks = state.tasks[dayData.key] || [];

      const hasTasks = dayTasks.length > 0;

      ctx.save();
      ctx.translate(HALF, HALF);
      ctx.rotate(theta);

      if (isSelected || isHovered || isToday) {
        ctx.beginPath();

        ctx.moveTo(innerStart - 20, 0);

        ctx.lineTo(HALF * 0.96, 0);

        if (isSelected) {
          ctx.strokeStyle = "rgba(232,155,60,0.38)";
          ctx.lineWidth = 3.5;
        } else if (isToday) {
          ctx.strokeStyle = "rgba(224,108,159,0.28)";
          ctx.lineWidth = 2.8;
        } else {
          ctx.strokeStyle = "rgba(255,255,255,0.16)";
          ctx.lineWidth = 2;
        }

        ctx.stroke();
      }

      if (dayData.day === 6) {
        ctx.save();

        ctx.translate(rMonth, 0);

        ctx.rotate(-Math.PI / 2);

        ctx.font = '600 40px "Space Grotesk", sans-serif';

        ctx.fillStyle =
          dayData.month === activeMonth ? "#f8fafc" : "rgba(255,255,255,0.72)";

        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        ctx.fillText(dayData.monthShort, 0, 0);

        ctx.restore();
      }

      if (dayData.isMonday) {
        ctx.beginPath();

        ctx.moveTo(rCW + 8, 0);

        ctx.lineTo(rDateNum - 14, 0);

        ctx.strokeStyle = "rgba(255,255,255,0.42)";

        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.beginPath();

        ctx.arc(rDateNum - 14, 0, 3.2, 0, Math.PI * 2);

        ctx.fillStyle = "#e5e7eb";
        ctx.fill();

        ctx.font = '400 14px "JetBrains Mono", monospace';

        ctx.fillStyle = "rgba(255,255,255,0.55)";

        ctx.textAlign = "right";
        ctx.textBaseline = "middle";

        ctx.fillText(dayData.cw, rCW, 0);
      }

      if (isToday) {
        drawTodayIndicator(rDateNum, isSelected);
      }

      ctx.font =
        isSelected || isToday
          ? '600 17px "JetBrains Mono", monospace'
          : '400 15.5px "JetBrains Mono", monospace';

      ctx.fillStyle = isSelected
        ? "#e89b3c"
        : isToday
        ? "#e06c9f"
        : hasTasks
        ? "#f1f5f9"
        : "rgba(255,255,255,0.58)";

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";

      ctx.fillText(dayData.dayPad, rDateNum, 0);

      ctx.font = '300 14.5px "Inter", sans-serif';

      ctx.fillStyle = isSelected
        ? "#f8fafc"
        : dayData.weekday === "Sun" || dayData.weekday === "Sat"
        ? "rgba(255,255,255,0.45)"
        : "rgba(255,255,255,0.65)";

      ctx.fillText(dayData.weekday, rDateDay, 0);

      if (isToday && !hasTasks) {
        ctx.font = '500 13px "JetBrains Mono", monospace';

        ctx.fillStyle = "rgba(224,108,159,0.9)";

        ctx.fillText("TODAY", rEventStart, 0);
      }

      if (hasTasks) {
        const count = dayTasks.length;

        const spread =
          count <= 2 ? 0.014 : Math.min(0.032, 0.014 + count * 0.003);

        dayTasks.forEach((task, index) => {
          const offsetAngle = (index - (count - 1) / 2) * spread;

          ctx.save();
          ctx.rotate(offsetAngle);

          const nodeColor = CAT_COLORS[task.cat] || CAT_COLORS.task;

          const ringIndex =
            (task.ring !== undefined ? task.ring : index * 2 + 1) %
            ringRadii.length;

          const nodeRadius = ringRadii[ringIndex];

          ctx.beginPath();
          ctx.setLineDash([2, 5]);

          ctx.moveTo(nodeRadius, 0);

          ctx.lineTo(rDateNum - 8, 0);

          ctx.strokeStyle = task.done
            ? "rgba(255,255,255,0.14)"
            : `${nodeColor}88`;

          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.setLineDash([]);

          if (task.done) {
            ctx.beginPath();

            ctx.arc(nodeRadius, 0, 5.5, 0, Math.PI * 2);

            ctx.strokeStyle = nodeColor;

            ctx.lineWidth = 2;
            ctx.stroke();
          } else {
            const glow = ctx.createRadialGradient(
              nodeRadius,
              0,
              1,
              nodeRadius,
              0,
              14
            );

            glow.addColorStop(0, `${nodeColor}cc`);

            glow.addColorStop(1, "rgba(0,0,0,0)");

            ctx.fillStyle = glow;
            ctx.beginPath();

            ctx.arc(nodeRadius, 0, 14, 0, Math.PI * 2);

            ctx.fill();

            ctx.beginPath();

            ctx.arc(nodeRadius, 0, 5.5, 0, Math.PI * 2);

            ctx.fillStyle = nodeColor;

            ctx.fill();
          }

          /*
           * Put labels into staggered radial lanes.
           * Angular spreading plus different lanes prevents
           * multiple labels from appearing on top of each other.
           */
          const lane = index % 3;

          const labelStart = rEventStart + 20 + lane * 54;

          ctx.font = '400 15px "Inter", sans-serif';

          ctx.fillStyle = task.done
            ? "rgba(255,255,255,0.34)"
            : "rgba(241,245,249,0.92)";

          ctx.textAlign = "left";
          ctx.textBaseline = "middle";

          const timePrefix = task.time ? `${task.time} · ` : "";

          const fullLabel = `${timePrefix}${task.title}`;

          const labelText = truncateCanvasText(fullLabel, HALF * 0.29);

          ctx.fillText(labelText, labelStart, 0);

          if (!task.done && task.cat === "milestone") {
            const textWidth = ctx.measureText(labelText).width;

            ctx.beginPath();

            ctx.arc(labelStart + textWidth + 12, 0, 3, 0, Math.PI * 2);

            ctx.fillStyle = nodeColor;

            ctx.fill();
          }

          ctx.restore();
        });
      }

      ctx.restore();
    }
  }

  // =========================================================
  // 3. THREE.JS SCENE
  // =========================================================

  const container = document.getElementById("webgl-container");

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance"
  });

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  renderer.setSize(window.innerWidth, window.innerHeight);

  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  scene.background = new THREE.Color(0x050608);

  const camera = new THREE.PerspectiveCamera(
    34,
    window.innerWidth / window.innerHeight,
    0.1,
    120
  );

  const DISC_RADIUS = 16;

  const dialTexture = new THREE.CanvasTexture(dialCanvas);

  dialTexture.anisotropy = Math.min(
    16,
    renderer.capabilities.getMaxAnisotropy()
  );

  dialTexture.minFilter = THREE.LinearMipmapLinearFilter;

  dialTexture.magFilter = THREE.LinearFilter;

  const discGeo = new THREE.CircleGeometry(DISC_RADIUS, 160);

  const discMat = new THREE.MeshBasicMaterial({
    map: dialTexture
  });

  const discGroup = new THREE.Group();

  const discMesh = new THREE.Mesh(discGeo, discMat);

  discGroup.add(discMesh);
  scene.add(discGroup);

  // =========================================================
  // STARFIELD
  // =========================================================

  const STAR_COUNT = 11000;

  const starPos = new Float32Array(STAR_COUNT * 3);

  const starCol = new Float32Array(STAR_COUNT * 3);

  const starSize = new Float32Array(STAR_COUNT);

  const starPhase = new Float32Array(STAR_COUNT);

  for (let i = 0; i < STAR_COUNT; i++) {
    const angle = Math.random() * Math.PI * 2;

    const bandBias = Math.pow(Math.random(), 0.65);

    const radius = DISC_RADIUS * (0.635 + bandBias * 0.36);

    starPos[i * 3] = Math.cos(angle) * radius;

    starPos[i * 3 + 1] = Math.sin(angle) * radius;

    starPos[i * 3 + 2] = (Math.random() - 0.5) * 0.06 + 0.02;

    const colorType = Math.random();

    if (colorType < 0.82) {
      starCol[i * 3] = 0.88;
      starCol[i * 3 + 1] = 0.91;
      starCol[i * 3 + 2] = 0.96;
    } else if (colorType < 0.94) {
      starCol[i * 3] = 0.91;
      starCol[i * 3 + 1] = 0.61;
      starCol[i * 3 + 2] = 0.24;
    } else {
      starCol[i * 3] = 0.88;
      starCol[i * 3 + 1] = 0.42;
      starCol[i * 3 + 2] = 0.62;
    }

    starSize[i] = 1.1 + Math.random() * 2.4;

    starPhase[i] = Math.random() * Math.PI * 2;
  }

  const starGeo = new THREE.BufferGeometry();

  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));

  starGeo.setAttribute("aColor", new THREE.BufferAttribute(starCol, 3));

  starGeo.setAttribute("aSize", new THREE.BufferAttribute(starSize, 1));

  starGeo.setAttribute("aPhase", new THREE.BufferAttribute(starPhase, 1));

  const starMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: {
        value: 0
      },

      uShimmer: {
        value: 1
      },

      uPixelRatio: {
        value: Math.min(window.devicePixelRatio || 1, 2)
      }
    },

    vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aPhase;

        varying vec3 vColor;
        varying float vAlpha;

        uniform float uTime;
        uniform float uShimmer;
        uniform float uPixelRatio;

        void main() {
          vColor = aColor;

          float twinkle =
            0.55 +
            0.45 *
            sin(
              uTime * 1.4 +
              aPhase
            );

          vAlpha = mix(
            0.68,
            twinkle,
            clamp(
              uShimmer,
              0.0,
              1.5
            )
          );

          vec4 mvPosition =
            modelViewMatrix *
            vec4(position, 1.0);

          gl_PointSize =
            aSize *
            uPixelRatio *
            (
              10.5 /
              -mvPosition.z
            );

          gl_Position =
            projectionMatrix *
            mvPosition;
        }
      `,

    fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          float d =
            length(
              gl_PointCoord -
              vec2(0.5)
            );

          if (d > 0.5) {
            discard;
          }

          float soft =
            smoothstep(
              0.5,
              0.12,
              d
            );

          gl_FragColor =
            vec4(
              vColor,
              soft *
              vAlpha *
              0.78
            );
        }
      `,

    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const starPoints = new THREE.Points(starGeo, starMat);

  discGroup.add(starPoints);

  // =========================================================
  // POST PROCESSING
  // =========================================================

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  const renderTarget = new THREE.WebGLRenderTarget(
    Math.floor(window.innerWidth * pixelRatio),
    Math.floor(window.innerHeight * pixelRatio),
    {
      minFilter: THREE.LinearFilter,

      magFilter: THREE.LinearFilter,

      format: THREE.RGBAFormat
    }
  );

  const postScene = new THREE.Scene();

  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const postMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: {
        value: renderTarget.texture
      },

      uResolution: {
        value: new THREE.Vector2(window.innerWidth, window.innerHeight)
      },

      uFocusY: {
        value: 0.5
      },

      uBlurAmount: {
        value: 1.15
      },

      uTime: {
        value: 0
      }
    },

    vertexShader: `
        varying vec2 vUv;

        void main() {
          vUv = uv;
          gl_Position =
            vec4(position, 1.0);
        }
      `,

    fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        uniform float uFocusY;
        uniform float uBlurAmount;
        uniform float uTime;

        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(
            sin(
              dot(
                p,
                vec2(
                  127.1,
                  311.7
                )
              )
            ) *
            43758.5453123
          );
        }

        void main() {
          float tiltedY =
            vUv.y +
            (vUv.x - 0.5) *
            0.10;

          float dist =
            abs(
              tiltedY -
              uFocusY
            );

          float coc =
            smoothstep(
              0.08,
              0.46,
              dist
            ) *
            uBlurAmount *
            0.013;

          vec2 aspect =
            vec2(
              uResolution.y /
              uResolution.x,
              1.0
            );

          vec4 col =
            vec4(0.0);

          if (coc < 0.0005) {
            col =
              texture2D(
                tDiffuse,
                vUv
              );
          } else {
            const int SAMPLES = 16;

            float goldenAngle =
              2.39996323;

            for (
              int i = 0;
              i < SAMPLES;
              i++
            ) {
              float fi =
                float(i);

              float r =
                sqrt(
                  (fi + 0.5) /
                  float(SAMPLES)
                ) *
                coc;

              float a =
                fi *
                goldenAngle;

              vec2 offset =
                vec2(
                  cos(a),
                  sin(a)
                ) *
                aspect *
                r;

              col +=
                texture2D(
                  tDiffuse,
                  clamp(
                    vUv + offset,
                    0.001,
                    0.999
                  )
                );
            }

            col /=
              float(SAMPLES);
          }

          float grain =
            (
              hash(
                vUv *
                uResolution +
                fract(uTime) *
                100.0
              ) -
              0.5
            ) *
            0.018;

          float vig =
            1.0 -
            smoothstep(
              0.55,
              1.25,
              length(
                (vUv - 0.5) *
                vec2(1.1, 1.0)
              )
            );

          col.rgb =
            col.rgb *
            mix(
              0.84,
              1.04,
              vig
            ) +
            grain;

          gl_FragColor = col;
        }
      `
  });

  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat);

  postScene.add(postQuad);

  function updateCameraFromTilt() {
    const tiltRad = (state.optics.tiltDeg * Math.PI) / 180;

    const distance = 9.8;
    const focusAnchorX = DISC_RADIUS * 0.56;

    camera.position.set(
      focusAnchorX + Math.sin(tiltRad) * 1.9,

      -Math.sin(tiltRad) * distance * 0.85,

      Math.cos(tiltRad) * distance * 0.85 + 1.4
    );

    camera.lookAt(focusAnchorX - 0.6, 0.25, 0);
  }

  let currentRotation = 0;
  let targetRotation = 0;

  function focusDateOnDial(key, immediate = false) {
    const index = dayIndexByKey.get(key);

    if (index === undefined) {
      return;
    }

    const desired = days[index].angle;

    let difference = desired - currentRotation;

    while (difference > Math.PI) {
      difference -= Math.PI * 2;
    }

    while (difference < -Math.PI) {
      difference += Math.PI * 2;
    }

    targetRotation = currentRotation + difference;

    if (immediate) {
      currentRotation = targetRotation;
    }
  }

  // =========================================================
  // 4. POINTER INTERACTION
  // =========================================================

  const raycaster = new THREE.Raycaster();

  const pointer = new THREE.Vector2();

  const tooltip = document.getElementById("hover-tooltip");

  let isDragging = false;
  let dragMoved = false;
  let lastPointerY = 0;

  function getDateFromPointer(clientX, clientY) {
    pointer.x = (clientX / window.innerWidth) * 2 - 1;

    pointer.y = -(clientY / window.innerHeight) * 2 + 1;

    raycaster.setFromCamera(pointer, camera);

    const hits = raycaster.intersectObject(discMesh);

    if (!hits.length) {
      return null;
    }

    const localPoint = discGroup.worldToLocal(hits[0].point.clone());

    const radius = Math.hypot(localPoint.x, localPoint.y);

    if (radius < DISC_RADIUS * 0.2 || radius > DISC_RADIUS * 0.99) {
      return null;
    }

    let angle = Math.atan2(-localPoint.y, localPoint.x);

    if (angle < 0) {
      angle += Math.PI * 2;
    }

    const index =
      Math.round((angle / (Math.PI * 2)) * DAYS_IN_YEAR) % DAYS_IN_YEAR;

    return days[index];
  }

  const webglElement = renderer.domElement;

  webglElement.addEventListener("pointerdown", function (event) {
    isDragging = true;
    dragMoved = false;
    lastPointerY = event.clientY;

    webglElement.setPointerCapture?.(event.pointerId);
  });

  window.addEventListener("pointermove", function (event) {
    if (isDragging) {
      const differenceY = event.clientY - lastPointerY;

      if (Math.abs(differenceY) > 2) {
        dragMoved = true;
      }

      lastPointerY = event.clientY;

      targetRotation -= differenceY * 0.0022;

      tooltip.style.opacity = "0";

      return;
    }

    const hitDay = getDateFromPointer(event.clientX, event.clientY);

    if (hitDay) {
      if (state.hoveredKey !== hitDay.key) {
        state.hoveredKey = hitDay.key;

        drawDialTexture();

        dialTexture.needsUpdate = true;
      }

      const taskTotal = (state.tasks[hitDay.key] || []).length;

      tooltip.textContent =
        `${hitDay.monthShort} ${hitDay.dayPad} · ${hitDay.weekday}` +
        (taskTotal ? ` (${taskTotal})` : "");

      tooltip.style.left = `${event.clientX}px`;

      tooltip.style.top = `${event.clientY}px`;

      tooltip.style.opacity = "1";

      webglElement.style.cursor = "pointer";
    } else {
      if (state.hoveredKey !== null) {
        state.hoveredKey = null;

        drawDialTexture();

        dialTexture.needsUpdate = true;
      }

      tooltip.style.opacity = "0";

      webglElement.style.cursor = "grab";
    }
  });

  window.addEventListener("pointerup", function (event) {
    if (isDragging && !dragMoved) {
      const hitDay = getDateFromPointer(event.clientX, event.clientY);

      if (hitDay) {
        selectDate(hitDay.key);
      }
    }

    isDragging = false;

    try {
      webglElement.releasePointerCapture?.(event.pointerId);
    } catch (error) {
      // Pointer capture may already be released.
    }
  });

  webglElement.addEventListener(
    "wheel",
    function (event) {
      event.preventDefault();

      targetRotation -= event.deltaY * 0.00085;
    },
    {
      passive: false
    }
  );

  // =========================================================
  // 5. UI RENDERING
  // =========================================================

  const monthStrip = document.getElementById("month-strip");

  const taskListElement = document.getElementById("task-list");

  const selectedCalendarWeekElement = document.getElementById("selected-cw");

  const selectedDateLabelElement = document.getElementById(
    "selected-date-label"
  );

  const taskCountElement = document.getElementById("task-count");

  const totalSummaryElement = document.getElementById("total-summary");

  const todayButton = document.getElementById("btn-today");

  const brandText = document.querySelector(".brand-pill span:last-child");

  if (brandText) {
    brandText.textContent = `ORBITAL CHRONO // ${YEAR}`;
  }

  const todayData = days[dayIndexByKey.get(TODAY_KEY)];

  if (todayData) {
    todayButton.title = `Jump to Today (${MONTHS[todayData.month]} ${
      todayData.day
    })`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      const characters = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      };

      return characters[character];
    });
  }

  function renderMonthStrip() {
    const selectedIndex = dayIndexByKey.get(state.selectedKey);

    const activeMonth =
      selectedIndex !== undefined ? days[selectedIndex].month : now.getMonth();

    monthStrip.innerHTML = MONTHS.map(function (month, index) {
      return `
            <button
              class="month-btn ${index === activeMonth ? "active" : ""}"
              data-month="${index}"
            >
              ${month}
            </button>
          `;
    }).join("");
  }

  monthStrip.addEventListener("click", function (event) {
    const button = event.target.closest(".month-btn");

    if (!button) {
      return;
    }

    const month = Number(button.dataset.month);

    const key = `${YEAR}-${String(month + 1).padStart(2, "0")}-01`;

    selectDate(key);
  });

  function renderTasks() {
    const selectedIndex = dayIndexByKey.get(state.selectedKey);

    if (selectedIndex === undefined) {
      return;
    }

    const dayData = days[selectedIndex];

    const todaySuffix = dayData.key === TODAY_KEY ? " · TODAY" : "";

    selectedCalendarWeekElement.textContent = `${dayData.cw} · DAY ${String(
      dayData.index + 1
    ).padStart(3, "0")}${todaySuffix}`;

    selectedDateLabelElement.textContent = `${dayData.weekday}, ${
      MONTHS[dayData.month]
    } ${dayData.day}`;

    const taskList = state.tasks[state.selectedKey] || [];

    const filteredTasks = taskList.filter(function (task) {
      if (state.filter === "pending") {
        return !task.done;
      }

      if (state.filter === "done") {
        return task.done;
      }

      return true;
    });

    taskCountElement.textContent = `${filteredTasks.length} ${
      filteredTasks.length === 1 ? "item" : "items"
    }`;

    if (!filteredTasks.length) {
      taskListElement.innerHTML = `
        <div class="empty-state">
          No orbital entries for
          ${MONTHS[dayData.month]} ${dayData.day}.
          <br />
          Add a milestone, event, or task below.
        </div>
      `;
    } else {
      taskListElement.innerHTML = filteredTasks
        .map(function (task) {
          const categoryColor = CAT_COLORS[task.cat] || CAT_COLORS.task;

          return `
              <div
                class="task-item ${task.done ? "done" : ""}"
                data-id="${escapeHtml(task.id)}"
              >
                <button
                  class="task-check"
                  data-cat="${escapeHtml(task.cat)}"
                  aria-label="Toggle complete"
                  type="button"
                >
                  <svg viewBox="0 0 12 10">
                    <polyline
                      points="1.5 5.5 4.5 8.5 10.5 1.5"
                    ></polyline>
                  </svg>
                </button>

                <div class="task-body">
                  <div
                    class="task-title"
                    title="${escapeHtml(task.title)}"
                  >
                    ${escapeHtml(task.title)}
                  </div>

                  <div class="task-meta">
                    <span class="cat-tag">
                      <span
                        class="cat-dot"
                        style="background:${categoryColor}"
                      ></span>

                      ${escapeHtml(task.cat.toUpperCase())}
                    </span>

                    ${
                      task.time ? `<span>· ${escapeHtml(task.time)}</span>` : ""
                    }
                  </div>
                </div>

                <button
                  class="task-del"
                  aria-label="Delete"
                  type="button"
                >
                  &times;
                </button>
              </div>
            `;
        })
        .join("");
    }

    let activeTotal = 0;

    Object.values(state.tasks).forEach(function (tasks) {
      tasks.forEach(function (task) {
        if (!task.done) {
          activeTotal++;
        }
      });
    });

    totalSummaryElement.textContent = `${activeTotal} ACTIVE ORBITAL NODES`;
  }

  function refreshAll(immediateDial = false) {
    renderMonthStrip();
    renderTasks();
    drawDialTexture();

    dialTexture.needsUpdate = true;

    if (immediateDial !== null) {
      focusDateOnDial(state.selectedKey, immediateDial);
    }
  }

  function selectDate(key, immediate = false) {
    if (!dayIndexByKey.has(key)) {
      return;
    }

    state.selectedKey = key;

    refreshAll(immediate);
  }

  taskListElement.addEventListener("click", function (event) {
    const itemElement = event.target.closest(".task-item");

    if (!itemElement) {
      return;
    }

    const id = itemElement.dataset.id;

    const taskList = state.tasks[state.selectedKey] || [];

    const task = taskList.find(function (item) {
      return item.id === id;
    });

    if (!task) {
      return;
    }

    if (event.target.closest(".task-check")) {
      task.done = !task.done;

      saveTasks();
      refreshAll(null);
    } else if (event.target.closest(".task-del")) {
      state.tasks[state.selectedKey] = taskList.filter(function (item) {
        return item.id !== id;
      });

      if (!state.tasks[state.selectedKey].length) {
        delete state.tasks[state.selectedKey];
      }

      saveTasks();
      refreshAll(null);
    }
  });

  document
    .querySelectorAll(".filter-pill[data-filter]")
    .forEach(function (button) {
      button.addEventListener("click", function () {
        document
          .querySelectorAll(".filter-pill[data-filter]")
          .forEach(function (item) {
            item.classList.remove("active");
          });

        button.classList.add("active");

        state.filter = button.dataset.filter;

        renderTasks();
      });
    });

  document
    .getElementById("cat-selector")
    .addEventListener("click", function (event) {
      const chip = event.target.closest(".cat-chip");

      if (!chip) {
        return;
      }

      document.querySelectorAll(".cat-chip").forEach(function (item) {
        item.classList.remove("selected");
      });

      chip.classList.add("selected");

      state.newCat = chip.dataset.cat;
    });

  document
    .getElementById("add-form")
    .addEventListener("submit", function (event) {
      event.preventDefault();

      const titleInput = document.getElementById("task-input");

      const timeInput = document.getElementById("time-input");

      const title = titleInput.value.trim();

      const taskTime = timeInput.value.trim();

      if (!title) {
        return;
      }

      if (!state.tasks[state.selectedKey]) {
        state.tasks[state.selectedKey] = [];
      }

      state.tasks[state.selectedKey].push({
        id: "t_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),

        title,
        time: taskTime,
        cat: state.newCat,

        ring: Math.floor(Math.random() * 8),

        done: false
      });

      saveTasks();

      titleInput.value = "";
      timeInput.value = "";

      refreshAll(null);

      titleInput.focus();
    });

  document
    .getElementById("btn-prev-day")
    .addEventListener("click", function () {
      const currentIndex = dayIndexByKey.get(state.selectedKey);

      const previousIndex = (currentIndex - 1 + DAYS_IN_YEAR) % DAYS_IN_YEAR;

      selectDate(days[previousIndex].key);
    });

  document
    .getElementById("btn-next-day")
    .addEventListener("click", function () {
      const currentIndex = dayIndexByKey.get(state.selectedKey);

      const nextIndex = (currentIndex + 1) % DAYS_IN_YEAR;

      selectDate(days[nextIndex].key);
    });

  todayButton.addEventListener("click", function () {
    selectDate(TODAY_KEY);
  });

  // =========================================================
  // OPTICS CONTROLS
  // =========================================================

  const opticsPanel = document.getElementById("optics-panel");

  const opticsButton = document.getElementById("btn-optics");

  const zenButton = document.getElementById("btn-zen");

  const hudElement = document.getElementById("hud");

  opticsButton.addEventListener("click", function () {
    opticsPanel.classList.toggle("open");

    opticsButton.classList.toggle("active");
  });

  zenButton.addEventListener("click", function () {
    hudElement.classList.toggle("zen-hidden");

    zenButton.classList.toggle("active");
  });

  const tiltControl = document.getElementById("ctrl-tilt");

  const blurControl = document.getElementById("ctrl-blur");

  const focusControl = document.getElementById("ctrl-focus");

  const shimmerControl = document.getElementById("ctrl-shimmer");

  const driftControl = document.getElementById("ctrl-drift");

  tiltControl.addEventListener("input", function () {
    state.optics.tiltDeg = Number(tiltControl.value);

    document.getElementById(
      "val-tilt"
    ).textContent = `${state.optics.tiltDeg}°`;

    updateCameraFromTilt();
  });

  blurControl.addEventListener("input", function () {
    state.optics.blur = Number(blurControl.value) / 100;

    document.getElementById("val-blur").textContent =
      state.optics.blur.toFixed(2);

    postMat.uniforms.uBlurAmount.value = state.optics.blur;
  });

  focusControl.addEventListener("input", function () {
    state.optics.focusY = Number(focusControl.value) / 100;

    document.getElementById("val-focus").textContent =
      state.optics.focusY.toFixed(2);

    postMat.uniforms.uFocusY.value = state.optics.focusY;
  });

  shimmerControl.addEventListener("input", function () {
    state.optics.shimmer = Number(shimmerControl.value) / 100;

    document.getElementById("val-shimmer").textContent =
      state.optics.shimmer.toFixed(2);

    starMat.uniforms.uShimmer.value = state.optics.shimmer;
  });

  driftControl.addEventListener("click", function () {
    state.optics.drift = !state.optics.drift;

    driftControl.classList.toggle("on", state.optics.drift);
  });

  document
    .getElementById("btn-reset-optics")
    .addEventListener("click", function () {
      state.optics = {
        tiltDeg: 54,
        blur: 1.15,
        focusY: 0.5,
        shimmer: 1,
        drift: false
      };

      tiltControl.value = 54;
      blurControl.value = 115;
      focusControl.value = 50;
      shimmerControl.value = 100;

      driftControl.classList.remove("on");

      document.getElementById("val-tilt").textContent = "54°";

      document.getElementById("val-blur").textContent = "1.15";

      document.getElementById("val-focus").textContent = "0.50";

      document.getElementById("val-shimmer").textContent = "1.00";

      updateCameraFromTilt();

      postMat.uniforms.uBlurAmount.value = 1.15;

      postMat.uniforms.uFocusY.value = 0.5;

      starMat.uniforms.uShimmer.value = 1;
    });

  // =========================================================
  // RESPONSIVE RESIZE
  // =========================================================

  window.addEventListener("resize", function () {
    const width = window.innerWidth;

    const height = window.innerHeight;

    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    camera.aspect = width / height;

    camera.updateProjectionMatrix();

    renderer.setPixelRatio(ratio);

    renderer.setSize(width, height);

    renderTarget.setSize(Math.floor(width * ratio), Math.floor(height * ratio));

    postMat.uniforms.uResolution.value.set(width, height);

    starMat.uniforms.uPixelRatio.value = ratio;
  });

  // =========================================================
  // 6. INITIALIZE AND ANIMATE
  // =========================================================

  updateCameraFromTilt();
  refreshAll(true);

  const clock = new THREE.Clock();
  let running = window.parent === window;

  function animate() {
    if (!running) return;
    requestAnimationFrame(animate);

    const elapsed = clock.getElapsedTime();

    if (state.optics.drift && !isDragging) {
      targetRotation -= 0.00045;
    }

    currentRotation += (targetRotation - currentRotation) * 0.085;

    discGroup.rotation.z = currentRotation;

    let normalizedAngle = currentRotation % (Math.PI * 2);

    if (normalizedAngle < 0) {
      normalizedAngle += Math.PI * 2;
    }

    const focalIndex =
      Math.round((normalizedAngle / (Math.PI * 2)) * DAYS_IN_YEAR) %
      DAYS_IN_YEAR;

    const focalDay = days[focalIndex];

    const focalElement = document.getElementById("focal-readout");

    if (focalElement && focalDay) {
      focalElement.textContent =
        `FOCAL BAND: ${focalDay.monthShort} ${
          focalDay.dayPad
        } (${focalDay.weekday.toUpperCase()})` +
        (focalDay.key === TODAY_KEY ? " · TODAY" : "") +
        " · SCROLL OR DRAG DIAL TO ORBIT";
    }

    starMat.uniforms.uTime.value = elapsed;

    postMat.uniforms.uTime.value = elapsed;

    renderer.setRenderTarget(renderTarget);

    renderer.render(scene, camera);

    renderer.setRenderTarget(null);

    renderer.render(postScene, postCamera);
  }

  addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    if (e.data === "lab:pause") running = false;
    if (e.data === "lab:play" && !running) {
      running = true;
      requestAnimationFrame(animate);
    }
  });
  if (running) animate();
  if (window.parent !== window)
    parent.postMessage({ type: "ready", source: "calendar" }, location.origin);
})();
