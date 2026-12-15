import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Zap,
  Sun,
  Wind,
  BatteryCharging,
  Factory,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Calculator,
  Activity,
  TrendingUp,
  DollarSign,
  Leaf,
  Globe,
  Check,
  X,
  Play,
  Pause,
  Sparkles,
  Moon,
  ArrowRight,
  ChevronRight,
  RefreshCw,
  Gauge,
  Layers,
  HelpCircle,
  Power,
} from 'lucide-react';

// ============================================================================
// 1. MICROGRID SCENARIO PRESETS & 24-HOUR TELEMETRY PROFILES
// ============================================================================
const GRID_SCENARIOS = [
  {
    id: 'solar-noon',
    label: 'Optimal Solar Noon',
    shortLabel: 'Solar Noon',
    timeHours: 12.5, // 12:30
    badge: 'PEAK RENEWABLE SURPLUS',
    isOutage: false,
    solarOverride: 21.6,
    windOverride: 13.2,
    loadOverride: 22.4,
    tariffOverride: 184,
    socPct: 78,
    bessMw: 8.2, // positive = charging, negative = discharging
    gridMw: 4.2, // positive = exporting to grid, negative = importing from grid
    freqHz: '60.00 Hz',
    carbonGPerKwh: 42,
    uptimePct: '99.99%',
    earnedToday: 4920,
    summary:
      'High Mojave solar irradiance (965 W/m²) + steady Tehachapi wind yields 34.8 MW clean output (86% renewable mix), charging Megapack BESS at +8.2 MW while exporting +4.2 MW to CAISO.',
  },
  {
    id: 'evening-peak',
    label: 'Evening Peak Arbitrage ($340/MWh)',
    shortLabel: 'Peak Arbitrage',
    timeHours: 19.5, // 19:30
    badge: 'AUTOBIDDER PEAK DISCHARGE',
    isOutage: false,
    solarOverride: 0.4,
    windOverride: 11.8,
    loadOverride: 23.8,
    tariffOverride: 340,
    socPct: 71,
    bessMw: -19.4, // discharging 19.4 MW
    gridMw: 7.8, // exporting 7.8 MW at $340/MWh
    freqHz: '60.01 Hz',
    carbonGPerKwh: 68,
    uptimePct: '99.99%',
    earnedToday: 9640,
    summary:
      'CAISO evening ramp spikes spot tariff to $340/MWh. AI Autobidder reverses Megapack flow to -19.4 MW discharge, covering 100% of AI campus load and exporting +7.8 MW peak power.',
  },
  {
    id: 'storm-cover',
    label: 'Passing Storm Cloud Cover',
    shortLabel: 'Storm Cover',
    timeHours: 14.0, // 14:00
    badge: 'SYNTHETIC INERTIA STABILIZED',
    isOutage: false,
    solarOverride: 5.4,
    windOverride: 14.1,
    loadOverride: 22.9,
    tariffOverride: 228,
    socPct: 74,
    bessMw: -5.2, // discharging to cover cloud transient
    gridMw: 1.8,
    freqHz: '59.99 Hz',
    carbonGPerKwh: 54,
    uptimePct: '99.99%',
    earnedToday: 5780,
    summary:
      'Cumulonimbus storm front drops PV array output by 75% in 90 seconds. Megapack LFP inverters inject -5.2 MW sub-cycle synthetic inertia while storm winds surge to 14.1 MW.',
  },
  {
    id: 'utility-blackout',
    label: 'Utility Blackout (Island Mode)',
    shortLabel: 'Island Mode',
    timeHours: 17.5, // 17:30
    badge: 'ISLANDED • GRID-FORMING ACTIVE',
    isOutage: true,
    solarOverride: 7.2,
    windOverride: 10.6,
    loadOverride: 22.4,
    tariffOverride: 0,
    socPct: 76,
    bessMw: -4.6, // balancing deficit in island mode
    gridMw: 0.0, // utility breaker open
    freqHz: '60.00 Hz',
    carbonGPerKwh: 29,
    uptimePct: '99.99%',
    earnedToday: 6150,
    summary:
      '230 kV utility feeder fault detected (0.0 V). Static transfer switch isolated Mojave AI Campus in 4.2 ms; Megapack grid-forming inverters hold 60.00 Hz without GPU cluster interruption.',
  },
];

// 24-Hour Baseline Curves (00:00 to 23:00)
const HOURS_24 = Array.from({ length: 24 }, (_, h) => h);

const BASELINE_24H = HOURS_24.map((h) => {
  // Solar bell curve peaking around 12:00-13:00 (max 22.8 MW)
  const solar =
    h < 6 || h > 19
      ? 0
      : Number(
          (22.8 * Math.pow(Math.sin(((h - 6) / 13) * Math.PI), 1.45)).toFixed(1)
        );

  // Wind curve stronger overnight and afternoon (9.2 to 14.4 MW)
  const wind = Number(
    (11.6 + 2.5 * Math.cos(((h - 2) / 24) * Math.PI * 2)).toFixed(1)
  );

  // AI Campus + EV Supercharger load (18.2 MW overnight to 24.4 MW late afternoon)
  const load = Number(
    (
      20.8 +
      2.6 * Math.sin(((h - 8) / 24) * Math.PI * 2) +
      (h >= 16 && h <= 21 ? 1.4 : 0)
    ).toFixed(1)
  );

  // CAISO Spot Tariff ($/MWh): low midday duck-curve ($58-$95), evening peak ($290-$345)
  let spotPrice = 92;
  if (h >= 0 && h <= 5) spotPrice = 74 + h * 3;
  else if (h >= 6 && h <= 9) spotPrice = 128 + (h - 6) * 14;
  else if (h >= 10 && h <= 14) spotPrice = 184 - Math.abs(12 - h) * 26;
  else if (h >= 15 && h <= 16) spotPrice = 215;
  else if (h >= 17 && h <= 21) spotPrice = 340 - Math.abs(19 - h) * 24;
  else spotPrice = 118;

  return {
    hour: h,
    label: `${String(h).padStart(2, '0')}:00`,
    solar,
    wind,
    load,
    spotPrice: Math.round(spotPrice),
  };
});

// AI Dispatch Strategies for Module 2
const DISPATCH_STRATEGIES = [
  {
    id: 'max-revenue',
    label: 'Max Peak-Shaving Revenue',
    shortDesc:
      'Charges during midday solar surplus; discharges aggressively into $280–$340/MWh evening peak windows.',
    dailyProfit: 8420,
    peakShavedKw: 14800,
    dailyCycles: 1.35,
    cfeScore: 91.4,
    minSocReserve: 20,
  },
  {
    id: 'zero-carbon-247',
    label: 'Zero-Carbon 24/7 Matching',
    shortDesc:
      'Shapes BESS discharge strictly to eliminate fossil grid imports during every single hour of the day.',
    dailyProfit: 6190,
    peakShavedKw: 11200,
    dailyCycles: 1.12,
    cfeScore: 98.7,
    minSocReserve: 25,
  },
  {
    id: 'storm-resilience',
    label: 'Storm Resilience Reserve (90% Min SoC)',
    shortDesc:
      'Maintains ≥90% Megapack state-of-charge (72 MWh) for instant 4.2 ms islanding and multi-hour ride-through.',
    dailyProfit: 3140,
    peakShavedKw: 6400,
    dailyCycles: 0.45,
    cfeScore: 87.2,
    minSocReserve: 90,
  },
];

// Commercial Solar + BESS Quick Presets for Module 3
const FACILITY_PRESETS = [
  {
    id: 'ai-campus',
    label: 'AI Compute Campus (3.5 MW)',
    peakDemandKw: 3500,
    solarKw: 4800,
    bessKwh: 12000,
    tariffPerKwh: 0.24,
  },
  {
    id: 'cold-hub',
    label: 'Cold-Chain Logistics (1.4 MW)',
    peakDemandKw: 1400,
    solarKw: 2100,
    bessKwh: 4500,
    tariffPerKwh: 0.21,
  },
  {
    id: 'ev-depot',
    label: 'EV Fleet Supercharger (2.6 MW)',
    peakDemandKw: 2600,
    solarKw: 3200,
    bessKwh: 9600,
    tariffPerKwh: 0.29,
  },
];

// ============================================================================
// 2. HIGH-DPI 60FPS ANIMATED MICROGRID POWER ROUTING CANVAS
// ============================================================================
function MicrogridPowerCanvas({
  telemetry,
  selectedNodeId,
  onSelectNode,
  isDark,
  isPaused,
}) {
  const canvasRef = useRef(null);
  const nodeHitBoxesRef = useRef([]);
  const stateRef = useRef({ telemetry, selectedNodeId, isDark, isPaused });

  useEffect(() => {
    stateRef.current = { telemetry, selectedNodeId, isDark, isPaused };
  }, [telemetry, selectedNodeId, isDark, isPaused]);

  useEffect(() => {
    let animId;
    let lastTime = performance.now();
    let phase = 0;

    const renderFrame = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const {
        telemetry: tel,
        selectedNodeId: selNode,
        isDark: dark,
        isPaused: paused,
      } = stateRef.current;

      if (!paused) {
        phase += dt;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
          const targetW = Math.round(rect.width * dpr);
          const targetH = Math.round(rect.height * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const ctx = canvas.getContext('2d');
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const w = rect.width;
          const h = rect.height;

          // 1. Background Grid & Radial Glow
          ctx.fillStyle = dark ? '#050908' : '#ECF5F2';
          ctx.fillRect(0, 0, w, h);

          // Subtle Engineering Coordinate Grid
          ctx.strokeStyle = dark
            ? 'rgba(16, 185, 129, 0.06)'
            : 'rgba(5, 150, 105, 0.09)';
          ctx.lineWidth = 1;
          const step = 36;
          for (let gx = step; gx < w; gx += step) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, h);
            ctx.stroke();
          }
          for (let gy = step; gy < h; gy += step) {
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(w, gy);
            ctx.stroke();
          }

          // Center Ambient Glow
          const centerX = w * 0.49;
          const centerY = h * 0.5;
          const ambient = ctx.createRadialGradient(
            centerX,
            centerY,
            10,
            centerX,
            centerY,
            Math.max(w, h) * 0.42
          );
          ambient.addColorStop(
            0,
            tel.isOutage
              ? 'rgba(244, 63, 94, 0.14)'
              : 'rgba(16, 185, 129, 0.14)'
          );
          ambient.addColorStop(1, 'rgba(16, 185, 129, 0)');
          ctx.fillStyle = ambient;
          ctx.fillRect(0, 0, w, h);

          // 2. Define 6 Microgrid Nodes in Responsive Coordinates
          const isCompact = w < 640;
          const nodeW = isCompact ? 132 : 182;
          const nodeH = isCompact ? 54 : 64;
          const hubR = isCompact ? 42 : 52;

          const nodes = {
            solar: {
              id: 'solar',
              x: isCompact ? 78 : w * 0.16,
              y: isCompact ? 56 : h * 0.22,
              title: 'Solar PV Array (24.0 MW)',
              shortTitle: 'Solar PV (24 MW)',
              metric: `${tel.solarMw.toFixed(1)} MW Output`,
              color: '#F59E0B',
            },
            wind: {
              id: 'wind',
              x: isCompact ? 78 : w * 0.16,
              y: isCompact ? h - 56 : h * 0.78,
              title: 'Wind Turbine Farm (14.5 MW)',
              shortTitle: 'Wind Farm (14.5 MW)',
              metric: `${tel.windMw.toFixed(1)} MW Output`,
              color: '#38BDF8',
            },
            hub: {
              id: 'hub',
              x: centerX,
              y: centerY,
              title: 'AI Autonomous Energy Router & Inverter',
              shortTitle: 'AI Energy Router',
              metric: tel.isOutage
                ? 'GRID-FORMING 60Hz'
                : '34.5 kV • 99.4% EFF',
              color: tel.isOutage ? '#F43F5E' : '#10B981',
              isHub: true,
            },
            bess: {
              id: 'bess',
              x: isCompact ? w - 78 : w * 0.83,
              y: isCompact ? 54 : h * 0.2,
              title: 'Megapack LFP Storage (80 MWh)',
              shortTitle: 'Megapack (80 MWh)',
              metric:
                tel.bessMw >= 0
                  ? `CHG +${tel.bessMw.toFixed(1)} MW (${tel.socPct}%)`
                  : `DIS ${tel.bessMw.toFixed(1)} MW (${tel.socPct}%)`,
              color: tel.bessMw >= 0 ? '#10B981' : '#F59E0B',
            },
            campus: {
              id: 'campus',
              x: isCompact ? w - 78 : w * 0.83,
              y: isCompact ? h * 0.5 : h * 0.52,
              title: 'Campus & EV Supercharger Load (22.4 MW)',
              shortTitle: 'Campus & EV Load',
              metric: `${tel.loadMw.toFixed(1)} MW Active`,
              color: '#10B981',
            },
            grid: {
              id: 'grid',
              x: isCompact ? w - 78 : w * 0.83,
              y: isCompact ? h - 52 : h * 0.84,
              title: 'Utility Grid Interconnect',
              shortTitle: 'Utility Grid (230 kV)',
              metric: tel.isOutage
                ? 'BREAKER OPEN (OUTAGE)'
                : tel.gridMw >= 0
                ? `EXPORT +${tel.gridMw.toFixed(1)} MW`
                : `IMPORT ${Math.abs(tel.gridMw).toFixed(1)} MW`,
              color: tel.isOutage
                ? '#F43F5E'
                : tel.gridMw >= 0
                ? '#38BDF8'
                : '#F59E0B',
            },
          };

          // Helper: Draw curved high-voltage bus line + animated directional particles
          const drawPowerConduit = ({
            from,
            to,
            mw,
            color,
            reverse = false,
            disabled = false,
            label = '',
          }) => {
            const p0 = reverse ? to : from;
            const p2 = reverse ? from : to;
            const cp = {
              x: (p0.x + p2.x) * 0.5,
              y: p0.y * 0.65 + p2.y * 0.35,
            };

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.quadraticCurveTo(cp.x, cp.y, p2.x, p2.y);

            if (disabled) {
              ctx.strokeStyle = 'rgba(244, 63, 94, 0.42)';
              ctx.lineWidth = 2;
              ctx.setLineDash([6, 6]);
              ctx.stroke();

              // Draw Breaker Open "X" marker midway
              const mx = 0.25 * p0.x + 0.5 * cp.x + 0.25 * p2.x;
              const my = 0.25 * p0.y + 0.5 * cp.y + 0.25 * p2.y;
              ctx.setLineDash([]);
              ctx.fillStyle = '#F43F5E';
              ctx.beginPath();
              ctx.arc(mx, my, 10, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(mx - 4, my - 4);
              ctx.lineTo(mx + 4, my + 4);
              ctx.moveTo(mx + 4, my - 4);
              ctx.lineTo(mx - 4, my + 4);
              ctx.stroke();
              ctx.restore();
              return;
            }

            // Outer glowing bus track
            ctx.strokeStyle = `${color}35`;
            ctx.lineWidth = Math.min(8, 3 + Math.abs(mw) * 0.22);
            ctx.stroke();

            // Inner sharp conductor
            ctx.strokeStyle = `${color}99`;
            ctx.lineWidth = 1.8;
            ctx.stroke();

            // Luminous flowing power packets
            const absMw = Math.abs(mw);
            if (absMw > 0.15) {
              const count = Math.max(3, Math.min(8, Math.round(absMw / 3.2)));
              const speed = 0.32 + Math.min(0.65, absMw * 0.025);
              for (let i = 0; i < count; i++) {
                const t = (phase * speed + i / count) % 1;
                const inv = 1 - t;
                const px = inv * inv * p0.x + 2 * inv * t * cp.x + t * t * p2.x;
                const py = inv * inv * p0.y + 2 * inv * t * cp.y + t * t * p2.y;

                // Glow halo
                ctx.fillStyle = `${color}44`;
                ctx.beginPath();
                ctx.arc(px, py, 7, 0, Math.PI * 2);
                ctx.fill();

                // Core photon dot
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(px, py, 3.4, 0, Math.PI * 2);
                ctx.fill();
              }
            }

            // Midpoint MW Flow Pill Label on Desktop
            if (!isCompact && label && absMw > 0.1) {
              const mx = 0.25 * p0.x + 0.5 * cp.x + 0.25 * p2.x;
              const my = 0.25 * p0.y + 0.5 * cp.y + 0.25 * p2.y;
              ctx.fillStyle = dark
                ? 'rgba(9, 15, 13, 0.92)'
                : 'rgba(255, 255, 255, 0.94)';
              ctx.strokeStyle = `${color}88`;
              ctx.lineWidth = 1;
              const pillW = 68;
              const pillH = 18;
              ctx.beginPath();
              ctx.roundRect(mx - pillW / 2, my - pillH / 2, pillW, pillH, 9);
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = color;
              ctx.font = '700 10px monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(label, mx, my + 0.5);
            }
            ctx.restore();
          };

          // 3. Render All 5 High-Voltage Power Conduits
          // Solar -> Center Hub
          drawPowerConduit({
            from: nodes.solar,
            to: nodes.hub,
            mw: tel.solarMw,
            color: '#F59E0B',
            label: `${tel.solarMw.toFixed(1)} MW`,
          });

          // Wind -> Center Hub
          drawPowerConduit({
            from: nodes.wind,
            to: nodes.hub,
            mw: tel.windMw,
            color: '#38BDF8',
            label: `${tel.windMw.toFixed(1)} MW`,
          });

          // Center Hub <-> Megapack BESS (reverses when discharging!)
          drawPowerConduit({
            from: nodes.hub,
            to: nodes.bess,
            mw: tel.bessMw,
            color: tel.bessMw >= 0 ? '#10B981' : '#F59E0B',
            reverse: tel.bessMw < 0,
            label: `${tel.bessMw >= 0 ? '+' : ''}${tel.bessMw.toFixed(1)} MW`,
          });

          // Center Hub -> Campus & EV Superchargers
          drawPowerConduit({
            from: nodes.hub,
            to: nodes.campus,
            mw: tel.loadMw,
            color: '#10B981',
            label: `${tel.loadMw.toFixed(1)} MW`,
          });

          // Center Hub <-> Utility Grid Interconnect
          drawPowerConduit({
            from: nodes.hub,
            to: nodes.grid,
            mw: tel.gridMw,
            color: tel.gridMw >= 0 ? '#38BDF8' : '#F59E0B',
            reverse: tel.gridMw < 0,
            disabled: tel.isOutage,
            label: `${tel.gridMw >= 0 ? '+' : ''}${tel.gridMw.toFixed(1)} MW`,
          });

          // 4. Render Center AI Autonomous Energy Router Hub
          const hub = nodes.hub;
          const isHubSelected = selNode === 'hub';
          const pulseScale = 1 + 0.07 * Math.sin(phase * 3.5);

          ctx.save();
          // Outer rotating dashed ring
          ctx.translate(hub.x, hub.y);
          ctx.save();
          ctx.rotate(phase * 0.6);
          ctx.strokeStyle = tel.isOutage
            ? 'rgba(244, 63, 94, 0.7)'
            : 'rgba(16, 185, 129, 0.55)';
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.arc(0, 0, hubR * pulseScale + 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          // Hub Core Circle
          ctx.fillStyle = dark ? '#0B1512' : '#FFFFFF';
          ctx.strokeStyle = isHubSelected ? '#FFFFFF' : hub.color;
          ctx.lineWidth = isHubSelected ? 3.2 : 2.4;
          ctx.beginPath();
          ctx.arc(0, 0, hubR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = hub.color;
          ctx.font = '800 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('AI ENERGY', 0, -9);
          ctx.fillText('ROUTER', 0, 3);

          ctx.fillStyle = dark ? '#94A3B8' : '#475569';
          ctx.font = '700 8.5px monospace';
          ctx.fillText(hub.metric, 0, 17);
          ctx.restore();

          // 5. Render Peripheral Equipment Cards
          const hitList = [{ id: 'hub', x: hub.x, y: hub.y, r: hubR + 8 }];

          ['solar', 'wind', 'bess', 'campus', 'grid'].forEach((key) => {
            const n = nodes[key];
            const isSel = selNode === n.id;
            const bx = n.x - nodeW / 2;
            const by = n.y - nodeH / 2;
            hitList.push({ id: n.id, x: n.x, y: n.y, r: nodeW * 0.52 });

            ctx.save();
            // Card shadow & fill
            ctx.fillStyle = dark
              ? isSel
                ? '#11221D'
                : '#0C1412'
              : isSel
              ? '#E0F2FE'
              : '#FFFFFF';
            ctx.strokeStyle = isSel ? n.color : `${n.color}77`;
            ctx.lineWidth = isSel ? 2.4 : 1.4;
            ctx.beginPath();
            ctx.roundRect(bx, by, nodeW, nodeH, 12);
            ctx.fill();
            ctx.stroke();

            // Left accent bar
            ctx.fillStyle = n.color;
            ctx.beginPath();
            ctx.roundRect(bx + 5, by + 8, 3.5, nodeH - 16, 2);
            ctx.fill();

            // Animated spinning wind turbine mini-icon on Wind node
            if (key === 'wind' && !isCompact) {
              ctx.save();
              ctx.translate(bx + nodeW - 18, by + 18);
              ctx.rotate(phase * (1.2 + tel.windMw * 0.18));
              ctx.strokeStyle = '#38BDF8';
              ctx.lineWidth = 1.6;
              for (let b = 0; b < 3; b++) {
                ctx.rotate((Math.PI * 2) / 3);
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.lineTo(0, -8);
                ctx.stroke();
              }
              ctx.restore();
            }

            // Megapack SoC mini progress bar on BESS node
            if (key === 'bess') {
              const barW = nodeW - 24;
              const barX = bx + 14;
              const barY = by + nodeH - 10;
              ctx.fillStyle = dark ? '#1A2B26' : '#E2E8F0';
              ctx.fillRect(barX, barY, barW, 4);
              ctx.fillStyle = tel.socPct < 30 ? '#F43F5E' : '#10B981';
              ctx.fillRect(barX, barY, (barW * tel.socPct) / 100, 4);
            }

            // Node Title & Live Metric
            ctx.fillStyle = dark ? '#F1F5F9' : '#0F172A';
            ctx.font = isCompact ? '700 10px sans-serif' : '700 11px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(
              isCompact ? n.shortTitle : n.title,
              bx + 14,
              by + (isCompact ? 21 : 23),
              nodeW - 22
            );

            ctx.fillStyle = n.color;
            ctx.font = isCompact
              ? '700 9.5px monospace'
              : '700 10.5px monospace';
            ctx.fillText(
              n.metric,
              bx + 14,
              by + (isCompact ? 38 : 42),
              nodeW - 20
            );
            ctx.restore();
          });

          nodeHitBoxesRef.current = hitList;

          // 6. Top-Left Radar Telemetry Header
          ctx.fillStyle = dark ? '#94A3B8' : '#475569';
          ctx.font = '600 10px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(
            `SCADA / IEEE-2030.5 BUS TELEMETRY • ${
              paused ? 'PAUSED' : '60FPS LIVE'
            } • CLICK ANY ASSET TO INSPECT`,
            12,
            16
          );
        }
      }

      animId = requestAnimationFrame(renderFrame);
    };

    animId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(animId);
  }, []);

  const handleCanvasClick = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;

    let hitId = null;
    let bestDist = Infinity;
    nodeHitBoxesRef.current.forEach((item) => {
      const d = Math.hypot(item.x - cx, item.y - cy);
      if (d <= item.r && d < bestDist) {
        bestDist = d;
        hitId = item.id;
      }
    });

    if (hitId) {
      onSelectNode(hitId);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleCanvasClick}
      className="w-full h-[300px] sm:h-[360px] rounded-xl block cursor-pointer"
    />
  );
}

// ============================================================================
// 3. MAIN APPLICATION — GRIDPULSE OS SMART ENERGY & MICROGRID CONTROL STUDIO
// ============================================================================
export default function App() {
  // Persistent Theme ('dark' CleanTech Obsidian Dark | 'light' Daylight Control Room Mode)
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('gridpulse_theme_v1') === 'light'
        ? 'light'
        : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('gridpulse_theme_v1', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Active Navigation Tab ('dispatch' | 'autobidder' | 'roi' | 'carbon')
  const [activeTab, setActiveTab] = useState('dispatch');

  // Persistent Active Scenario & Time-of-Day State
  const [dispatchControl, setDispatchControl] = useState(() => {
    try {
      const saved = localStorage.getItem('gridpulse_scenario_v1');
      if (saved) return JSON.parse(saved);
    } catch {
      // Ignore parse errors
    }
    return {
      scenarioId: 'solar-noon',
      timeHours: 12.5,
      useManualTime: false,
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        'gridpulse_scenario_v1',
        JSON.stringify(dispatchControl)
      );
    } catch {
      // Ignore storage errors
    }
  }, [dispatchControl]);

  const [isAutoCycling, setIsAutoCycling] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState('hub');

  // Auto-Cycle 24h Timer
  useEffect(() => {
    if (!isAutoCycling) return;
    const timer = setInterval(() => {
      setDispatchControl((prev) => {
        const nextHour = (prev.timeHours + 0.5) % 24;
        return {
          ...prev,
          timeHours: nextHour,
          useManualTime: true,
        };
      });
    }, 650);
    return () => clearInterval(timer);
  }, [isAutoCycling]);

  // Persistent Module 2: AI Dispatch Strategy
  const [strategyId, setStrategyId] = useState(() => {
    try {
      return localStorage.getItem('gridpulse_strategy_v1') || 'max-revenue';
    } catch {
      return 'max-revenue';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('gridpulse_strategy_v1', strategyId);
    } catch {
      // Ignore storage errors
    }
  }, [strategyId]);

  const [hoveredHour, setHoveredHour] = useState(19);

  // Persistent Module 3: Commercial Solar + Battery ROI Calculator Settings
  const [roiInputs, setRoiInputs] = useState(() => {
    try {
      const saved = localStorage.getItem('gridpulse_roi_v1');
      if (saved) return JSON.parse(saved);
    } catch {
      // Ignore parse errors
    }
    return {
      peakDemandKw: 3500,
      solarKw: 4800,
      bessKwh: 12000,
      tariffPerKwh: 0.24,
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem('gridpulse_roi_v1', JSON.stringify(roiInputs));
    } catch {
      // Ignore storage errors
    }
  }, [roiInputs]);

  // Modals & Toast Feedback
  const [dispatchLogOpen, setDispatchLogOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);

  const showToast = useCallback((text) => {
    setToastMsg(text);
    setTimeout(() => {
      setToastMsg((curr) => (curr === text ? null : curr));
    }, 3200);
  }, []);

  // ==========================================================================
  // 4. REAL-TIME MICROGRID TELEMETRY & KPI ENGINE
  // ==========================================================================
  const activeScenario = useMemo(
    () =>
      GRID_SCENARIOS.find((s) => s.id === dispatchControl.scenarioId) ||
      GRID_SCENARIOS[0],
    [dispatchControl.scenarioId]
  );

  const liveTelemetry = useMemo(() => {
    const isOutage = activeScenario.isOutage;

    // When a scenario preset is clicked directly and user hasn't scrubbed the time slider
    if (!dispatchControl.useManualTime) {
      const totalClean =
        activeScenario.solarOverride + activeScenario.windOverride;
      const renewableMixPct = Math.min(
        100,
        Math.round(
          (totalClean / Math.max(1, activeScenario.loadOverride + 18)) * 100
        )
      );
      return {
        timeHours: activeScenario.timeHours,
        solarMw: activeScenario.solarOverride,
        windMw: activeScenario.windOverride,
        totalCleanMw: Number(totalClean.toFixed(1)),
        renewableMixPct:
          activeScenario.id === 'solar-noon' ? 86 : renewableMixPct,
        loadMw: activeScenario.loadOverride,
        bessMw: activeScenario.bessMw,
        socPct: activeScenario.socPct,
        mwhStored: Number(((activeScenario.socPct / 100) * 80).toFixed(1)),
        gridMw: activeScenario.gridMw,
        tariffPerMwh: activeScenario.tariffOverride,
        earnedToday: activeScenario.earnedToday,
        freqHz: activeScenario.freqHz,
        carbonGPerKwh: activeScenario.carbonGPerKwh,
        uptimePct: activeScenario.uptimePct,
        isOutage,
        badge: activeScenario.badge,
        summary: activeScenario.summary,
      };
    }

    // Dynamic Time-of-Day Interpolation (00:00 to 23:30)
    const h = dispatchControl.timeHours;
    const hFloor = Math.floor(h) % 24;
    const hNext = (hFloor + 1) % 24;
    const frac = h - Math.floor(h);

    const rowA = BASELINE_24H[hFloor];
    const rowB = BASELINE_24H[hNext];

    const stormFactor = activeScenario.id === 'storm-cover' ? 0.32 : 1.0;
    const solarMw = Number(
      ((rowA.solar + (rowB.solar - rowA.solar) * frac) * stormFactor).toFixed(1)
    );
    const windMw = Number(
      (rowA.wind + (rowB.wind - rowA.wind) * frac).toFixed(1)
    );
    const loadMw = Number(
      (rowA.load + (rowB.load - rowA.load) * frac).toFixed(1)
    );
    const tariffPerMwh = isOutage
      ? 0
      : Math.round(rowA.spotPrice + (rowB.spotPrice - rowA.spotPrice) * frac);

    const netGen = solarMw + windMw - loadMw;

    let bessMw = 0;
    let gridMw = 0;
    if (isOutage) {
      // Islanded: Megapack absorbs surplus or covers deficit exactly
      bessMw = Number(Math.max(-24, Math.min(24, netGen)).toFixed(1));
      gridMw = 0;
    } else if (tariffPerMwh >= 250) {
      // Evening peak arbitrage: discharge Megapack aggressively to sell at peak tariff
      bessMw = -18.6;
      gridMw = Number((netGen - bessMw).toFixed(1));
    } else if (netGen > 0) {
      // Midday clean surplus: charge Megapack + export remaining
      bessMw = Number(Math.min(14.5, netGen * 0.68).toFixed(1));
      gridMw = Number((netGen - bessMw).toFixed(1));
    } else {
      // Overnight / low solar: gentle battery support + minor grid balance
      bessMw = Number(Math.max(-8.0, netGen * 0.55).toFixed(1));
      gridMw = Number((netGen - bessMw).toFixed(1));
    }

    const socPct = Math.min(
      96,
      Math.max(38, Math.round(64 + Math.sin(((h - 7) / 24) * Math.PI * 2) * 18))
    );
    const totalCleanMw = Number((solarMw + windMw).toFixed(1));
    const renewableMixPct = Math.min(
      100,
      Math.max(44, Math.round((totalCleanMw / (loadMw + 16)) * 100))
    );
    const carbonGPerKwh = isOutage
      ? 24
      : Math.max(28, Math.round(145 - renewableMixPct * 1.15));

    return {
      timeHours: h,
      solarMw,
      windMw,
      totalCleanMw,
      renewableMixPct,
      loadMw,
      bessMw,
      socPct,
      mwhStored: Number(((socPct / 100) * 80).toFixed(1)),
      gridMw,
      tariffPerMwh,
      earnedToday: Math.round(3200 + h * 265 + (tariffPerMwh > 240 ? 1850 : 0)),
      freqHz: '60.00 Hz',
      carbonGPerKwh,
      uptimePct: '99.99%',
      isOutage,
      badge: isOutage
        ? 'ISLANDED • GRID-FORMING ACTIVE'
        : tariffPerMwh >= 250
        ? 'AUTOBIDDER PEAK DISCHARGE'
        : 'AUTONOMOUS DISPATCH ACTIVE',
      summary: `Simulated time ${String(Math.floor(h)).padStart(2, '0')}:${
        h % 1 >= 0.5 ? '30' : '00'
      } — Clean generation ${totalCleanMw} MW (${renewableMixPct}% renewable mix), BESS ${
        bessMw >= 0 ? `charging +${bessMw}` : `discharging ${bessMw}`
      } MW.`,
    };
  }, [activeScenario, dispatchControl]);

  // Format Time-of-Day string (e.g. "12:30")
  const formattedTime = useMemo(() => {
    const h = Math.floor(liveTelemetry.timeHours);
    const m = liveTelemetry.timeHours % 1 >= 0.5 ? '30' : '00';
    return `${String(h).padStart(2, '0')}:${m}`;
  }, [liveTelemetry.timeHours]);

  // Selected Node Detailed Inspector Object
  const inspectedNode = useMemo(() => {
    const map = {
      solar: {
        name: 'Solar PV Array (24.0 MW)',
        role: 'Bifacial Single-Axis Tracker Field',
        liveValue: `${liveTelemetry.solarMw.toFixed(1)} MW DC/AC`,
        subMetric: 'Irradiance: 965 W/m² • Cell Temp: 31.4°C',
        status: liveTelemetry.solarMw > 0.5 ? 'MPPT TRACKING' : 'NIGHT STANDBY',
        accent: 'text-[#F59E0B]',
      },
      wind: {
        name: 'Wind Turbine Farm (14.5 MW)',
        role: '5 × 2.9 MW Direct-Drive Turbines',
        liveValue: `${liveTelemetry.windMw.toFixed(1)} MW Output`,
        subMetric: 'Hub Wind Speed: 11.4 m/s • Pitch: 4.2°',
        status: 'ACTIVE GENERATION',
        accent: 'text-[#38BDF8]',
      },
      hub: {
        name: 'AI Autonomous Energy Router & Inverter',
        role: '34.5 kV Medium-Voltage Solid-State Bus',
        liveValue: liveTelemetry.freqHz,
        subMetric: 'THD < 1.1% • 4.2 ms Islanding Transfer',
        status: liveTelemetry.isOutage ? 'GRID-FORMING' : 'OPTIMAL SYNC',
        accent: liveTelemetry.isOutage ? 'text-[#F43F5E]' : 'text-[#10B981]',
      },
      bess: {
        name: 'Megapack LFP Storage (80 MWh)',
        role: '20 × 4.0 MWh Liquid-Cooled LFP Units',
        liveValue: `${liveTelemetry.socPct}% (${liveTelemetry.mwhStored} MWh)`,
        subMetric:
          liveTelemetry.bessMw >= 0
            ? `Charging at +${liveTelemetry.bessMw.toFixed(1)} MW`
            : `Discharging at ${liveTelemetry.bessMw.toFixed(1)} MW`,
        status: liveTelemetry.bessMw >= 0 ? 'CHARGING' : 'DISCHARGING',
        accent: 'text-[#10B981]',
      },
      campus: {
        name: 'Campus & EV Supercharger Load (22.4 MW)',
        role: 'H100 AI Compute Hall + 48 × 350 kW V4 Stalls',
        liveValue: `${liveTelemetry.loadMw.toFixed(1)} MW Load`,
        subMetric: 'Power Factor: 0.996 • Zero Throttling',
        status: '100% ENERGIZED',
        accent: 'text-[#10B981]',
      },
      grid: {
        name: 'Utility Grid Interconnect',
        role: 'CAISO 230 kV Substation Point of Common Coupling',
        liveValue: liveTelemetry.isOutage
          ? '0.0 kV (OUTAGE)'
          : `${liveTelemetry.gridMw >= 0 ? '+' : ''}${liveTelemetry.gridMw.toFixed(
              1
            )} MW`,
        subMetric: liveTelemetry.isOutage
          ? 'Main Vacuum Breaker Tripped Open'
          : `Spot Tariff: $${liveTelemetry.tariffPerMwh} / MWh`,
        status: liveTelemetry.isOutage ? 'ISLANDED' : 'SYNCHRONIZED',
        accent: liveTelemetry.isOutage ? 'text-[#F43F5E]' : 'text-[#38BDF8]',
      },
    };
    return map[selectedNodeId] || map.hub;
  }, [selectedNodeId, liveTelemetry]);

  // ==========================================================================
  // 5. MODULE 2: 24-HOUR AUTOBIDDER SERIES & STRATEGY COMPUTATION
  // ==========================================================================
  const activeStrategy = useMemo(
    () =>
      DISPATCH_STRATEGIES.find((s) => s.id === strategyId) ||
      DISPATCH_STRATEGIES[0],
    [strategyId]
  );

  const autobidder24hSeries = useMemo(() => {
    let soc = activeStrategy.id === 'storm-resilience' ? 92 : 68;
    return BASELINE_24H.map((row) => {
      const totalGen = Number((row.solar + row.wind).toFixed(1));
      const surplus = totalGen - row.load;

      let bessDispatch = 0;
      if (activeStrategy.id === 'max-revenue') {
        if (row.spotPrice >= 260 && soc > 22) {
          bessDispatch = -18.5;
        } else if (surplus > 0 && soc < 94) {
          bessDispatch = Math.min(14.0, surplus * 0.85);
        }
      } else if (activeStrategy.id === 'zero-carbon-247') {
        if (surplus < 0 && soc > 25) {
          bessDispatch = Math.max(-18.0, surplus);
        } else if (surplus > 0 && soc < 96) {
          bessDispatch = Math.min(15.0, surplus);
        }
      } else {
        // Storm Resilience Reserve (90% min SoC)
        if (soc < 92) {
          bessDispatch = 6.5;
        } else if (row.spotPrice >= 310 && soc > 90) {
          bessDispatch = -4.2;
        }
      }

      soc = Math.min(
        98,
        Math.max(activeStrategy.minSocReserve, soc + bessDispatch * 1.15)
      );
      const gridResidual = Math.max(
        0,
        Number((row.load - totalGen + Math.min(0, bessDispatch)).toFixed(1))
      );

      return {
        ...row,
        totalGen,
        bessDispatch: Number(bessDispatch.toFixed(1)),
        socPct: Math.round(soc),
        gridResidual,
      };
    });
  }, [activeStrategy]);

  // ==========================================================================
  // 6. MODULE 3: COMMERCIAL SOLAR + BESS ROI & SIZING CALCULATIONS
  // ==========================================================================
  const roiResults = useMemo(() => {
    const grossCapex = roiInputs.solarKw * 1450 + roiInputs.bessKwh * 340;
    const itcCredit = Math.round(grossCapex * 0.3); // 30% Federal ITC Tax Credit
    const netCapex = Math.round(grossCapex - itcCredit);

    // Annual kWh generated by solar (1,620 kWh/kW/yr Mojave/SW capacity factor)
    const annualSolarKwh = roiInputs.solarKw * 1620;
    const energyBillSavings = annualSolarKwh * roiInputs.tariffPerKwh * 0.92;

    // Peak demand charge shaving ($19/kW/mo * 12 mos on shaved peak)
    const shavedKw = Math.min(
      roiInputs.peakDemandKw * 0.65,
      roiInputs.bessKwh * 0.32
    );
    const demandChargeSavings = shavedKw * 19 * 12;

    // Autobidder TOU arbitrage value
    const arbitrageSavings =
      roiInputs.bessKwh * 365 * 0.24 * roiInputs.tariffPerKwh;

    const annualSavings = Math.round(
      energyBillSavings + demandChargeSavings + arbitrageSavings
    );
    const paybackYears = Number(
      (netCapex / Math.max(1, annualSavings)).toFixed(1)
    );

    // 15-Year Net IRR estimation
    const total15YrCash = annualSavings * 15 * 1.08;
    const netIrrPct = Number(
      Math.min(
        42.0,
        Math.max(6.5, ((total15YrCash / Math.max(1, netCapex) - 1) / 7.5) * 100)
      ).toFixed(1)
    );

    // Annual CO2e avoided (0.385 metric tons per MWh displaced)
    const annualCo2Tons = Math.round(
      ((annualSolarKwh + roiInputs.bessKwh * 140) / 1000) * 0.385
    );

    const cashflowBars = Array.from({ length: 15 }, (_, idx) => {
      const yr = idx + 1;
      const cumulative = Math.round(
        -netCapex + annualSavings * yr * (1 + (yr - 1) * 0.012)
      );
      return { yr, cumulative };
    });

    return {
      grossCapex,
      itcCredit,
      netCapex,
      annualSavings,
      paybackYears,
      netIrrPct,
      annualCo2Tons,
      cashflowBars,
    };
  }, [roiInputs]);

  // ==========================================================================
  // 7. MODULE 4: 24/7 CARBON-FREE ENERGY (CFE) & ESG SUMMARY EXPORT
  // ==========================================================================
  const cfeSummary = useMemo(() => {
    const avgCfe = Number(
      (
        autobidder24hSeries.reduce((acc, r) => {
          const cleanServed = Math.min(
            r.load,
            r.totalGen + Math.max(0, -r.bessDispatch)
          );
          return acc + (cleanServed / Math.max(1, r.load)) * 100;
        }, 0) / 24
      ).toFixed(1)
    );

    const locationBasedTons = 3420;
    const marketMatchedTons = Math.round(
      locationBasedTons * (1 - avgCfe / 100)
    );
    const avoidedTons = locationBasedTons - marketMatchedTons;

    return {
      avgCfe,
      solarSharePct: 52,
      windSharePct: 31,
      bessSharePct: Number(Math.max(4, avgCfe - 83).toFixed(1)),
      gridResidualPct: Number(Math.max(0, 100 - avgCfe).toFixed(1)),
      locationBasedTons,
      marketMatchedTons,
      avoidedTons,
    };
  }, [autobidder24hSeries]);

  const buildExecutiveReportText = () => {
    return [
      'GRIDPULSE OS — AUTONOMOUS MICROGRID & 24/7 CFE EXECUTIVE DISPATCH LOG',
      'Facility: Mojave AI Campus Microgrid • 48.5 MW Capacity',
      '--------------------------------------------------------------------',
      `1. Clean Generation Output: ${liveTelemetry.totalCleanMw} MW (${liveTelemetry.renewableMixPct}% Renewable Mix)`,
      `2. Megapack BESS State of Charge: ${liveTelemetry.socPct}% (${liveTelemetry.mwhStored} MWh) • ${
        liveTelemetry.bessMw >= 0
          ? `Charging +${liveTelemetry.bessMw} MW`
          : `Discharging ${liveTelemetry.bessMw} MW`
      }`,
      `3. Spot Grid Tariff & Arbitrage: $${liveTelemetry.tariffPerMwh} / MWh • +$${liveTelemetry.earnedToday.toLocaleString()} Earned Today`,
      `4. Grid Frequency & Carbon Intensity: ${liveTelemetry.freqHz} • ${liveTelemetry.carbonGPerKwh} gCO2/kWh • ${liveTelemetry.uptimePct} Uptime`,
      `5. 24/7 Hourly CFE Match Score: ${cfeSummary.avgCfe}% (${cfeSummary.avoidedTons.toLocaleString()} tCO2e Scope 2 Avoided)`,
      '',
      `ACTIVE DISPATCH MODE: ${activeScenario.label} (${liveTelemetry.badge})`,
      liveTelemetry.summary,
    ].join('\n');
  };

  const handleCopyReport = () => {
    const text = buildExecutiveReportText();
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('Copied AI Dispatch & ESG Summary to clipboard!');
    } catch {
      showToast('Summary ready in modal.');
    }
  };

  const handleDownloadReport = () => {
    const text = buildExecutiveReportText();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'GridPulse-OS-Dispatch-ESG-Report.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Downloaded GridPulse-OS-Dispatch-ESG-Report.txt');
  };

  // Toggle Utility Grid Outage / Island Mode from Header
  const handleToggleGridOutage = () => {
    setActiveTab('dispatch');
    setIsAutoCycling(false);
    if (activeScenario.isOutage) {
      setDispatchControl({
        scenarioId: 'solar-noon',
        timeHours: 12.5,
        useManualTime: false,
      });
      showToast('Utility Grid Re-Synchronized — Normal 230 kV Tie Restored.');
    } else {
      setDispatchControl({
        scenarioId: 'utility-blackout',
        timeHours: 17.5,
        useManualTime: false,
      });
      setSelectedNodeId('grid');
      showToast('ISLAND MODE ENGAGED: Utility Outage Isolated in 4.2 ms!');
    }
  };

  // ==========================================================================
  // 8. THEME TOKENS (CLEANTECH OBSIDIAN DARK VS. DAYLIGHT CONTROL ROOM MODE)
  // ==========================================================================
  const isDark = theme === 'dark';

  const ui = isDark
    ? {
        page: 'bg-[#060A09] text-[#F1F5F9]',
        header: 'bg-[#080E0C]/95 border-[#182924] backdrop-blur-md',
        card: 'bg-[#0C1311] border-[#182924] shadow-[0_14px_34px_rgba(0,0,0,0.45)]',
        subCard: 'bg-[#101B18] border-[#1F352E]',
        muted: 'text-[#94A3B8]',
        emeraldText: 'text-[#10B981]',
        amberText: 'text-[#F59E0B]',
        cyanText: 'text-[#38BDF8]',
        roseText: 'text-[#F43F5E]',
        activeTab:
          'bg-[#10B981]/15 border-[#10B981]/75 text-[#6EE7B7] shadow-[0_0_15px_rgba(16,185,129,0.16)]',
        hover: 'hover:bg-[#15241F]',
      }
    : {
        page: 'bg-[#F8FAFC] text-[#0F172A]',
        header: 'bg-white/95 border-[#CBD5E1] backdrop-blur-md',
        card: 'bg-white border-[#CBD5E1] shadow-[0_10px_28px_rgba(15,23,42,0.06)]',
        subCard: 'bg-[#F1F5F9] border-[#CBD5E1]',
        muted: 'text-[#475569]',
        emeraldText: 'text-[#059669]',
        amberText: 'text-[#D97706]',
        cyanText: 'text-[#0284C7]',
        roseText: 'text-[#E11D48]',
        activeTab: 'bg-[#10B981]/15 border-[#059669] text-[#047857]',
        hover: 'hover:bg-[#E2E8F0]/75',
      };

  const NAV_TABS = [
    { id: 'dispatch', label: '01. Live Microgrid Dispatch', icon: Zap },
    {
      id: 'autobidder',
      label: '02. Autobidder & Tariff Curve',
      icon: TrendingUp,
    },
    { id: 'roi', label: '03. Commercial Solar + BESS ROI', icon: Calculator },
    { id: 'carbon', label: '04. Scope 2 Carbon & ESG', icon: Leaf },
  ];

  // ==========================================================================
  // 9. RENDER GRIDPULSE OS SMART ENERGY WORKSTATION
  // ==========================================================================
  return (
    <div className={`min-h-dvh w-full flex flex-col ${ui.page}`}>
      {/* TOP CONTROL ROOM HEADER */}
      <header className={`sticky top-0 z-30 border-b ${ui.header}`}>
        <div className="max-w-[1480px] mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand Mark + Microgrid Capacity Badge */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#10B981] via-[#38BDF8] to-[#F59E0B] flex items-center justify-center text-slate-950 shadow-md shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold tracking-tight text-sm sm:text-base">
                  GridPulse OS
                </span>
                <span
                  className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${ui.subCard} ${ui.emeraldText}`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
                  <span>Mojave AI Campus Microgrid • 48.5 MW Capacity</span>
                </span>
              </div>
              <p className={`text-[10px] font-mono sm:hidden ${ui.emeraldText}`}>
                Mojave Microgrid • 48.5 MW
              </p>
            </div>
          </div>

          {/* Right Control Room Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleGridOutage}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                liveTelemetry.isOutage
                  ? 'bg-[#F43F5E] text-white border-[#FDA4AF] shadow-sm'
                  : `${ui.subCard} ${ui.roseText} ${ui.hover}`
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                {liveTelemetry.isOutage
                  ? 'Island Mode Active (Restore Grid)'
                  : 'Simulate Grid Outage'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label="Toggle Daylight Control Room Mode or Obsidian Dark"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${ui.subCard} ${ui.hover}`}
            >
              {isDark ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden md:inline">Daylight Room</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-emerald-700" />
                  <span className="hidden md:inline">Obsidian Dark</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDispatchLogOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-[#10B981] to-[#38BDF8] text-slate-950 shadow-xs hover:opacity-95 transition-opacity"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Dispatch Log</span>
            </button>

            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label="Control Room Tour"
              className={`p-1.5 rounded-xl border transition-colors ${ui.subCard} ${ui.hover}`}
            >
              <HelpCircle className={`w-4 h-4 ${ui.emeraldText}`} />
            </button>
          </div>
        </div>

        {/* 4 Clean Studio Navigation Tabs */}
        <div
          className={`border-t px-3 sm:px-6 py-1.5 ${
            isDark
              ? 'border-[#12201C] bg-[#060B0A]'
              : 'border-[#E2E8F0] bg-[#F1F5F9]'
          }`}
        >
          <div className="max-w-[1480px] mx-auto flex items-center gap-2 overflow-x-auto">
            {NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap transition-all ${
                    isActive
                      ? ui.activeTab
                      : `${ui.card} ${ui.muted} ${ui.hover}`
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* FLOATING TOAST FEEDBACK */}
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl border border-[#10B981]/55 bg-[#0C1311]/95 text-[#F1F5F9] shadow-2xl backdrop-blur-md flex items-center gap-2 text-xs">
          <Check className="w-4 h-4 text-[#10B981] shrink-0" />
          <span className="font-medium">{toastMsg}</span>
        </div>
      )}

      {/* ======================================================================
          MAIN ENERGY WORKSTATION CONTAINER
         ====================================================================== */}
      <main className="flex-1 max-w-[1480px] w-full mx-auto px-3 sm:px-6 py-4 space-y-4">
        {/* TOP 4 REAL-TIME ENERGY KPI CARDS */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {/* KPI 1: Clean Generation Output */}
          <div className={`rounded-2xl border p-3.5 sm:p-4 space-y-1.5 ${ui.card}`}>
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-semibold ${ui.muted}`}>
                Clean Generation Output
              </span>
              <Sun className={`w-4 h-4 ${ui.amberText}`} />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xl sm:text-2xl font-mono font-extrabold">
                {liveTelemetry.totalCleanMw.toFixed(1)} MW
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#10B981]/15 text-[#10B981]">
                {liveTelemetry.renewableMixPct}% Renewable Mix
              </span>
            </div>
          </div>

          {/* KPI 2: Megapack BESS State of Charge */}
          <div className={`rounded-2xl border p-3.5 sm:p-4 space-y-1.5 ${ui.card}`}>
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-semibold ${ui.muted}`}>
                Megapack BESS State of Charge
              </span>
              <BatteryCharging className={`w-4 h-4 ${ui.emeraldText}`} />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-lg sm:text-xl font-mono font-extrabold">
                {liveTelemetry.socPct}% • {liveTelemetry.mwhStored} MWh
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  liveTelemetry.bessMw >= 0
                    ? 'bg-[#10B981]/15 text-[#10B981]'
                    : 'bg-[#F59E0B]/15 text-[#F59E0B]'
                }`}
              >
                {liveTelemetry.bessMw >= 0
                  ? `Charging +${liveTelemetry.bessMw.toFixed(1)} MW`
                  : `Discharging ${liveTelemetry.bessMw.toFixed(1)} MW`}
              </span>
            </div>
          </div>

          {/* KPI 3: Spot Grid Tariff & Arbitrage */}
          <div className={`rounded-2xl border p-3.5 sm:p-4 space-y-1.5 ${ui.card}`}>
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-semibold ${ui.muted}`}>
                Spot Grid Tariff &amp; Arbitrage
              </span>
              <DollarSign className={`w-4 h-4 ${ui.cyanText}`} />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xl sm:text-2xl font-mono font-extrabold">
                {liveTelemetry.isOutage
                  ? 'ISLANDED'
                  : `$${liveTelemetry.tariffPerMwh} / MWh`}
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#38BDF8]/15 text-[#38BDF8]">
                +${liveTelemetry.earnedToday.toLocaleString()} Earned Today
              </span>
            </div>
          </div>

          {/* KPI 4: Grid Frequency & Carbon Intensity */}
          <div
            className={`rounded-2xl border p-3.5 sm:p-4 space-y-1.5 transition-colors ${
              liveTelemetry.isOutage
                ? 'border-[#F43F5E]/70 bg-[#F43F5E]/10'
                : ui.card
            }`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-semibold ${ui.muted}`}>
                Grid Frequency &amp; Carbon Intensity
              </span>
              <Activity
                className={`w-4 h-4 ${
                  liveTelemetry.isOutage ? ui.roseText : ui.emeraldText
                }`}
              />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-lg sm:text-xl font-mono font-extrabold">
                {liveTelemetry.freqHz} • {liveTelemetry.carbonGPerKwh} gCO2/kWh
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#10B981]/15 text-[#10B981]">
                {liveTelemetry.uptimePct} Uptime
              </span>
            </div>
          </div>
        </section>

        {/* ====================================================================
            MODULE 1 — LIVE 60FPS ANIMATED MICROGRID POWER ROUTING CANVAS
           ==================================================================== */}
        {activeTab === 'dispatch' && (
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Left 8 Columns: Scenario Selector, Time-of-Day Scrubber & Live Power Canvas */}
            <div
              className={`xl:col-span-8 rounded-2xl border p-4 space-y-3.5 ${ui.card}`}
            >
              {/* Header & Time-of-Day Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm sm:text-base font-bold">
                    Live Autonomous Microgrid Power Routing &amp; Inverter Bus
                  </h2>
                  <p className={`text-xs ${ui.muted}`}>
                    Trigger grid scenarios or scrub the 24-hour clock to watch
                    AI Autobidder reverse Megapack &amp; grid power flows
                  </p>
                </div>

                {/* Time-of-Day Slider + Auto-Cycle 24h Button */}
                <div
                  className={`flex flex-wrap items-center gap-2.5 px-3 py-1.5 rounded-xl border ${ui.subCard}`}
                >
                  <span
                    className={`text-xs font-mono font-extrabold ${ui.emeraldText}`}
                  >
                    {formattedTime}
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="23.5"
                    step="0.5"
                    aria-label="Time of Day Slider"
                    value={liveTelemetry.timeHours}
                    onChange={(e) => {
                      setIsAutoCycling(false);
                      setDispatchControl((prev) => ({
                        ...prev,
                        timeHours: Number(e.target.value),
                        useManualTime: true,
                      }));
                    }}
                    className="w-24 sm:w-32 accent-[#10B981] cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => setIsAutoCycling((c) => !c)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                      isAutoCycling
                        ? 'bg-[#10B981] text-slate-950'
                        : `${ui.card} ${ui.emeraldText} ${ui.hover}`
                    }`}
                  >
                    {isAutoCycling ? (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>Stop 24h</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3" />
                        <span>Auto-Cycle 24h</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* 4 One-Click Grid Scenario Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {GRID_SCENARIOS.map((sc) => {
                  const isActive =
                    dispatchControl.scenarioId === sc.id &&
                    !dispatchControl.useManualTime;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => {
                        setIsAutoCycling(false);
                        setDispatchControl({
                          scenarioId: sc.id,
                          timeHours: sc.timeHours,
                          useManualTime: false,
                        });
                        showToast(`Activated Scenario: ${sc.label}`);
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        isActive
                          ? sc.isOutage
                            ? 'border-[#F43F5E] bg-[#F43F5E]/15 text-[#F43F5E]'
                            : 'border-[#10B981] bg-[#10B981]/15 text-[#10B981]'
                          : `${ui.subCard} ${ui.hover}`
                      }`}
                    >
                      <span className="text-xs font-bold block leading-snug">
                        {sc.label}
                      </span>
                      <span
                        className={`text-[10px] font-mono block mt-0.5 ${ui.muted}`}
                      >
                        {sc.isOutage
                          ? 'Breaker Open • 60.00 Hz'
                          : `${
                              sc.bessMw >= 0
                                ? `BESS +${sc.bessMw} MW`
                                : `BESS ${sc.bessMw} MW`
                            } • $${sc.tariffOverride}/MWh`}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* High-DPI 60FPS Microgrid Power Routing Canvas */}
              <MicrogridPowerCanvas
                telemetry={liveTelemetry}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                isDark={isDark}
                isPaused={false}
              />

              {/* Live Autonomous Dispatch Status Strip */}
              <div
                className={`p-3 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs ${
                  liveTelemetry.isOutage
                    ? 'border-[#F43F5E]/60 bg-[#F43F5E]/10'
                    : ui.subCard
                }`}
              >
                <div className="space-y-0.5">
                  <span
                    className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                      liveTelemetry.isOutage
                        ? 'bg-[#F43F5E] text-white'
                        : 'bg-[#10B981]/20 text-[#10B981]'
                    }`}
                  >
                    {liveTelemetry.badge}
                  </span>
                  <p className={`text-xs leading-relaxed pt-0.5 ${ui.muted}`}>
                    {liveTelemetry.summary}
                  </p>
                </div>
              </div>
            </div>

            {/* Right 4 Columns: Asset Telemetry Inspector & Live Power Balance */}
            <div className="xl:col-span-4 space-y-4">
              <div className={`rounded-2xl border p-4 space-y-3.5 ${ui.card}`}>
                <div className="flex items-center justify-between pb-2.5 border-b border-emerald-900/30">
                  <div>
                    <span
                      className={`text-[10px] font-mono uppercase ${ui.emeraldText}`}
                    >
                      Selected Microgrid Asset
                    </span>
                    <h3 className="text-sm sm:text-base font-bold mt-0.5">
                      {inspectedNode.name}
                    </h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${ui.subCard} ${inspectedNode.accent}`}
                  >
                    {inspectedNode.status}
                  </span>
                </div>

                {/* Quick Asset Selector Pills */}
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'solar', label: 'Solar PV' },
                    { id: 'wind', label: 'Wind Farm' },
                    { id: 'hub', label: 'AI Router' },
                    { id: 'bess', label: 'Megapack' },
                    { id: 'campus', label: 'AI Campus' },
                    { id: 'grid', label: '230kV Grid' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedNodeId(item.id)}
                      className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold transition-colors ${
                        selectedNodeId === item.id
                          ? 'bg-[#10B981] text-slate-950 border-[#6EE7B7]'
                          : `${ui.subCard} ${ui.muted} ${ui.hover}`
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Node Live Telemetry Cards */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div
                    className={`p-3 rounded-xl border col-span-2 ${ui.subCard}`}
                  >
                    <span className={`block text-[10px] ${ui.muted}`}>
                      Equipment Architecture
                    </span>
                    <strong>{inspectedNode.role}</strong>
                  </div>
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`block text-[10px] ${ui.muted}`}>
                      Live Bus Telemetry
                    </span>
                    <strong className={`font-mono ${inspectedNode.accent}`}>
                      {inspectedNode.liveValue}
                    </strong>
                  </div>
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`block text-[10px] ${ui.muted}`}>
                      SCADA Health
                    </span>
                    <strong className={`font-mono ${ui.emeraldText}`}>
                      NOMINAL • 0 FAULTS
                    </strong>
                  </div>
                  <div
                    className={`p-3 rounded-xl border col-span-2 ${ui.subCard}`}
                  >
                    <span className={`block text-[10px] ${ui.muted}`}>
                      Sub-Cycle Operating Parameters
                    </span>
                    <strong className="font-mono text-[11px]">
                      {inspectedNode.subMetric}
                    </strong>
                  </div>
                </div>

                {/* Real-Time Microgrid Bus Balance Ledger */}
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-bold">
                    Real-Time Megawatt Bus Balance
                  </p>
                  <div className="space-y-1.5 text-xs font-mono">
                    <div
                      className={`p-2.5 rounded-xl border flex justify-between ${ui.subCard}`}
                    >
                      <span className={ui.muted}>Solar + Wind Generation</span>
                      <span className={ui.emeraldText}>
                        +{liveTelemetry.totalCleanMw.toFixed(1)} MW
                      </span>
                    </div>
                    <div
                      className={`p-2.5 rounded-xl border flex justify-between ${ui.subCard}`}
                    >
                      <span className={ui.muted}>AI Campus + EV Load</span>
                      <span>-{liveTelemetry.loadMw.toFixed(1)} MW</span>
                    </div>
                    <div
                      className={`p-2.5 rounded-xl border flex justify-between ${ui.subCard}`}
                    >
                      <span className={ui.muted}>Megapack LFP Flow</span>
                      <span
                        className={
                          liveTelemetry.bessMw >= 0 ? ui.cyanText : ui.amberText
                        }
                      >
                        {liveTelemetry.bessMw >= 0
                          ? `-${liveTelemetry.bessMw.toFixed(1)} MW (Chg)`
                          : `+${Math.abs(liveTelemetry.bessMw).toFixed(
                              1
                            )} MW (Dis)`}
                      </span>
                    </div>
                    <div
                      className={`p-2.5 rounded-xl border flex justify-between ${ui.subCard}`}
                    >
                      <span className={ui.muted}>CAISO 230 kV Tie-Line</span>
                      <span
                        className={
                          liveTelemetry.isOutage ? ui.roseText : ui.cyanText
                        }
                      >
                        {liveTelemetry.isOutage
                          ? '0.0 MW (OPEN)'
                          : `${
                              liveTelemetry.gridMw >= 0 ? '+' : ''
                            }${liveTelemetry.gridMw.toFixed(1)} MW`}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ====================================================================
            MODULE 2 — 24-HOUR GENERATION, LOAD & BATTERY ARBITRAGE TERMINAL
           ==================================================================== */}
        {activeTab === 'autobidder' && (
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Left 8 Columns: Dual-Layer 24h Generation/Load & Spot Price SVG Chart */}
            <div
              className={`xl:col-span-8 rounded-2xl border p-4 space-y-4 ${ui.card}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <TrendingUp className={`w-4 h-4 ${ui.emeraldText}`} />
                    <h2 className="text-sm sm:text-base font-bold">
                      24-Hour Generation, Campus Load &amp; Spot Grid Tariff
                      Curve
                    </h2>
                  </div>
                  <p className={`text-xs mt-0.5 ${ui.muted}`}>
                    Hover across any hour to inspect Solar + Wind output, AI
                    Campus demand, Megapack dispatch, and CAISO $/MWh price
                  </p>
                </div>

                {/* Chart Legend */}
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                    <span>Clean Gen (MW)</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8]" />
                    <span>Campus Load (MW)</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
                    <span>Spot Price ($/MWh)</span>
                  </span>
                </div>
              </div>

              {/* Dual-Layer Responsive SVG Chart */}
              <div
                className={`rounded-xl border p-3 ${
                  isDark
                    ? 'bg-[#070C0B] border-[#182924]'
                    : 'bg-[#F8FAFC] border-[#CBD5E1]'
                }`}
              >
                <svg
                  viewBox="0 0 840 265"
                  className="w-full h-[225px] sm:h-[265px] overflow-visible select-none"
                >
                  {(() => {
                    const maxMw = 40;
                    const maxPrice = 380;
                    const mapX = (h) => 54 + (h / 23) * 730;
                    const mapMwY = (mw) => 225 - (mw / maxMw) * 195;
                    const mapPriceY = (p) => 225 - (p / maxPrice) * 195;

                    const genPoints = autobidder24hSeries
                      .map(
                        (r) =>
                          `${mapX(r.hour).toFixed(1)},${mapMwY(
                            r.totalGen
                          ).toFixed(1)}`
                      )
                      .join(' ');
                    const genArea = `54,225 ${genPoints} ${mapX(23).toFixed(
                      1
                    )},225`;

                    const loadPoints = autobidder24hSeries
                      .map(
                        (r) =>
                          `${mapX(r.hour).toFixed(1)},${mapMwY(r.load).toFixed(
                            1
                          )}`
                      )
                      .join(' ');

                    const pricePoints = autobidder24hSeries
                      .map(
                        (r) =>
                          `${mapX(r.hour).toFixed(1)},${mapPriceY(
                            r.spotPrice
                          ).toFixed(1)}`
                      )
                      .join(' ');

                    const hoverRow =
                      autobidder24hSeries[hoveredHour] ||
                      autobidder24hSeries[19];
                    const hx = mapX(hoverRow.hour);

                    return (
                      <>
                        {/* Horizontal Grid Lines & Left MW / Right $/MWh Axis Labels */}
                        {[0, 10, 20, 30, 40].map((mwVal) => {
                          const y = mapMwY(mwVal);
                          const priceVal = Math.round(
                            (mwVal / maxMw) * maxPrice
                          );
                          return (
                            <g key={mwVal}>
                              <line
                                x1="54"
                                y1={y}
                                x2="784"
                                y2={y}
                                stroke={isDark ? '#182924' : '#CBD5E1'}
                                strokeDasharray="3 3"
                              />
                              <text
                                x="46"
                                y={y + 4}
                                textAnchor="end"
                                fill={isDark ? '#94A3B8' : '#475569'}
                                fontSize="10"
                                fontFamily="monospace"
                              >
                                {mwVal}MW
                              </text>
                              <text
                                x="792"
                                y={y + 4}
                                textAnchor="start"
                                fill="#F59E0B"
                                fontSize="10"
                                fontFamily="monospace"
                              >
                                ${priceVal}
                              </text>
                            </g>
                          );
                        })}

                        {/* Clean Generation Shaded Area + Line */}
                        <polygon
                          points={genArea}
                          fill="#10B981"
                          opacity={isDark ? '0.16' : '0.18'}
                        />
                        <polyline
                          fill="none"
                          stroke="#10B981"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={genPoints}
                        />

                        {/* Campus Load Line */}
                        <polyline
                          fill="none"
                          stroke="#38BDF8"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={loadPoints}
                        />

                        {/* Spot Grid Price ($/MWh) Dashed Curve */}
                        <polyline
                          fill="none"
                          stroke="#F59E0B"
                          strokeWidth="2.4"
                          strokeDasharray="6 4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={pricePoints}
                        />

                        {/* Hover Crosshair */}
                        <line
                          x1={hx}
                          y1="26"
                          x2={hx}
                          y2="225"
                          stroke={isDark ? '#F1F5F9' : '#0F172A'}
                          strokeWidth="1.2"
                          strokeDasharray="3 3"
                        />

                        {/* Hover Dots */}
                        <circle
                          cx={hx}
                          cy={mapMwY(hoverRow.totalGen)}
                          r="5"
                          fill="#10B981"
                          stroke="#FFFFFF"
                          strokeWidth="1.8"
                        />
                        <circle
                          cx={hx}
                          cy={mapMwY(hoverRow.load)}
                          r="4.5"
                          fill="#38BDF8"
                          stroke="#FFFFFF"
                          strokeWidth="1.8"
                        />
                        <circle
                          cx={hx}
                          cy={mapPriceY(hoverRow.spotPrice)}
                          r="5"
                          fill="#F59E0B"
                          stroke="#FFFFFF"
                          strokeWidth="1.8"
                        />

                        {/* Interactive Invisible Hover Columns & X-Axis Labels */}
                        {autobidder24hSeries.map((r) => {
                          const x = mapX(r.hour);
                          return (
                            <g
                              key={r.hour}
                              onMouseEnter={() => setHoveredHour(r.hour)}
                              onClick={() => setHoveredHour(r.hour)}
                              className="cursor-pointer"
                            >
                              <rect
                                x={x - 15}
                                y="20"
                                width="30"
                                height="215"
                                fill="transparent"
                              />
                              {r.hour % 3 === 0 && (
                                <text
                                  x={x}
                                  y="246"
                                  textAnchor="middle"
                                  fill={isDark ? '#94A3B8' : '#475569'}
                                  fontSize="10"
                                  fontFamily="monospace"
                                >
                                  {r.label}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </>
                    );
                  })()}
                </svg>
              </div>

              {/* Hovered Hour Telemetry Strip */}
              {(() => {
                const hr =
                  autobidder24hSeries[hoveredHour] || autobidder24hSeries[19];
                return (
                  <div
                    className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${ui.subCard}`}
                  >
                    <span className="font-mono font-extrabold">
                      Hour {hr.label} Telemetry:
                    </span>
                    <div className="flex flex-wrap items-center gap-4 font-mono">
                      <span>
                        Solar + Wind:{' '}
                        <strong className={ui.emeraldText}>
                          {hr.totalGen} MW
                        </strong>
                      </span>
                      <span>
                        Campus Load:{' '}
                        <strong className={ui.cyanText}>{hr.load} MW</strong>
                      </span>
                      <span>
                        Spot Tariff:{' '}
                        <strong className={ui.amberText}>
                          ${hr.spotPrice}/MWh
                        </strong>
                      </span>
                      <span>
                        BESS SoC: <strong>{hr.socPct}%</strong>
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Right 4 Columns: AI Dispatch Strategy Selector & Arbitrage Projections */}
            <div className="xl:col-span-4 space-y-4">
              <div className={`rounded-2xl border p-4 space-y-3.5 ${ui.card}`}>
                <div>
                  <span
                    className={`text-[10px] font-mono uppercase ${ui.emeraldText}`}
                  >
                    Tesla Autobidder-Grade Optimization
                  </span>
                  <h3 className="text-sm sm:text-base font-bold mt-0.5">
                    AI Dispatch Strategy Selector
                  </h3>
                </div>

                {/* 3 Dispatch Strategy Radio Cards */}
                <div className="space-y-2">
                  {DISPATCH_STRATEGIES.map((st) => {
                    const selected = st.id === strategyId;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setStrategyId(st.id);
                          showToast(
                            `Switched AI Dispatch Strategy: ${st.label}`
                          );
                        }}
                        className={`w-full p-3 rounded-xl border text-left transition-all ${
                          selected
                            ? 'border-[#10B981] bg-[#10B981]/15'
                            : `${ui.subCard} ${ui.hover}`
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">{st.label}</span>
                          <span
                            className={`text-xs font-mono font-extrabold ${ui.emeraldText}`}
                          >
                            +${st.dailyProfit.toLocaleString()}/d
                          </span>
                        </div>
                        <p
                          className={`text-[11px] leading-relaxed mt-1 ${ui.muted}`}
                        >
                          {st.shortDesc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Projected Daily Arbitrage & Battery Cycle Metrics */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Daily Arbitrage Profit
                    </span>
                    <p
                      className={`text-lg font-mono font-extrabold mt-0.5 ${ui.emeraldText}`}
                    >
                      +${activeStrategy.dailyProfit.toLocaleString()}
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Daily BESS Cycles
                    </span>
                    <p
                      className={`text-lg font-mono font-extrabold mt-0.5 ${ui.cyanText}`}
                    >
                      {activeStrategy.dailyCycles.toFixed(2)} cyc
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Peak Demand Shaved
                    </span>
                    <p className="text-base font-mono font-extrabold mt-0.5">
                      {(activeStrategy.peakShavedKw / 1000).toFixed(1)} MW
                    </p>
                  </div>
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      24/7 CFE Match
                    </span>
                    <p
                      className={`text-base font-mono font-extrabold mt-0.5 ${ui.amberText}`}
                    >
                      {activeStrategy.cfeScore}%
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ====================================================================
            MODULE 3 — PRACTICAL COMMERCIAL SOLAR + BATTERY ROI & SIZING CALCULATOR
           ==================================================================== */}
        {activeTab === 'roi' && (
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Left 6 Columns: Facility Peak Demand, Solar, Battery & Tariff Sliders */}
            <div
              className={`xl:col-span-6 rounded-2xl border p-4 space-y-3.5 ${ui.card}`}
            >
              <div className="flex items-center gap-2">
                <Calculator className={`w-4 h-4 ${ui.emeraldText}`} />
                <div>
                  <h2 className="text-sm sm:text-base font-bold">
                    Commercial Solar + Battery ROI &amp; Sizing Calculator
                  </h2>
                  <p className={`text-xs ${ui.muted}`}>
                    Model CapEx (net of 30% Federal ITC), annual bill savings,
                    payback period &amp; 15-year IRR for commercial facilities
                  </p>
                </div>
              </div>

              {/* 3 Commercial Facility Quick Presets */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {FACILITY_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setRoiInputs({
                        peakDemandKw: preset.peakDemandKw,
                        solarKw: preset.solarKw,
                        bessKwh: preset.bessKwh,
                        tariffPerKwh: preset.tariffPerKwh,
                      });
                      showToast(`Loaded ${preset.label} sizing profile.`);
                    }}
                    className={`p-2 rounded-xl border text-left transition-colors ${ui.subCard} ${ui.hover}`}
                  >
                    <span className="text-[11px] font-bold block">
                      {preset.label}
                    </span>
                    <span className={`text-[10px] font-mono ${ui.emeraldText}`}>
                      {preset.solarKw.toLocaleString()} kW PV •{' '}
                      {(preset.bessKwh / 1000).toFixed(1)} MWh
                    </span>
                  </button>
                ))}
              </div>

              {/* 4 Required Commercial Sizing Sliders */}
              <div className="space-y-2.5">
                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-bold">Facility Peak Demand</span>
                    <span className={`font-mono font-extrabold ${ui.cyanText}`}>
                      {roiInputs.peakDemandKw.toLocaleString()} kW
                    </span>
                  </div>
                  <input
                    type="range"
                    min="250"
                    max="5000"
                    step="250"
                    value={roiInputs.peakDemandKw}
                    onChange={(e) =>
                      setRoiInputs((r) => ({
                        ...r,
                        peakDemandKw: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#38BDF8] cursor-pointer"
                  />
                </div>

                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-bold">Solar Array Size (kW DC)</span>
                    <span className={`font-mono font-extrabold ${ui.amberText}`}>
                      {roiInputs.solarKw.toLocaleString()} kW
                    </span>
                  </div>
                  <input
                    type="range"
                    min="250"
                    max="10000"
                    step="250"
                    value={roiInputs.solarKw}
                    onChange={(e) =>
                      setRoiInputs((r) => ({
                        ...r,
                        solarKw: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#F59E0B] cursor-pointer"
                  />
                </div>

                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-bold">
                      Battery Storage Capacity (kWh)
                    </span>
                    <span
                      className={`font-mono font-extrabold ${ui.emeraldText}`}
                    >
                      {roiInputs.bessKwh.toLocaleString()} kWh (
                      {(roiInputs.bessKwh / 1000).toFixed(1)} MWh)
                    </span>
                  </div>
                  <input
                    type="range"
                    min="500"
                    max="25000"
                    step="500"
                    value={roiInputs.bessKwh}
                    onChange={(e) =>
                      setRoiInputs((r) => ({
                        ...r,
                        bessKwh: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#10B981] cursor-pointer"
                  />
                </div>

                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-bold">
                      Commercial Utility Tariff ($/kWh)
                    </span>
                    <span className="font-mono font-extrabold">
                      ${roiInputs.tariffPerKwh.toFixed(2)} / kWh
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.10"
                    max="0.42"
                    step="0.01"
                    value={roiInputs.tariffPerKwh}
                    onChange={(e) =>
                      setRoiInputs((r) => ({
                        ...r,
                        tariffPerKwh: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#10B981] cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {/* Right 6 Columns: Financial & Carbon Returns + 15-Year Cumulative Cash Flow */}
            <div className="xl:col-span-6 space-y-4">
              <div className={`rounded-2xl border p-4 space-y-4 ${ui.card}`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm sm:text-base font-bold">
                    Project Financial &amp; Decarbonization Returns
                  </h3>
                  <span
                    className={`px-2.5 py-1 rounded-lg border text-xs font-mono font-bold ${ui.subCard} ${ui.emeraldText}`}
                  >
                    30% IRA ITC Applied
                  </span>
                </div>

                {/* 5 Required Output Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Net CapEx (After 30% ITC)
                    </span>
                    <p className="text-lg font-mono font-extrabold mt-0.5">
                      ${(roiResults.netCapex / 1000000).toFixed(2)}M
                    </p>
                  </div>

                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Annual Bill Savings
                    </span>
                    <p
                      className={`text-lg font-mono font-extrabold mt-0.5 ${ui.emeraldText}`}
                    >
                      ${roiResults.annualSavings.toLocaleString()}
                    </p>
                  </div>

                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Payback Period
                    </span>
                    <p
                      className={`text-lg font-mono font-extrabold mt-0.5 ${ui.cyanText}`}
                    >
                      {roiResults.paybackYears} Years
                    </p>
                  </div>

                  <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      15-Year Net IRR %
                    </span>
                    <p
                      className={`text-lg font-mono font-extrabold mt-0.5 ${ui.amberText}`}
                    >
                      {roiResults.netIrrPct}% IRR
                    </p>
                  </div>

                  <div
                    className={`p-3 rounded-xl border col-span-2 ${ui.subCard}`}
                  >
                    <span className={`text-[10px] uppercase ${ui.muted}`}>
                      Annual CO2e Avoided (Metric Tons)
                    </span>
                    <p
                      className={`text-lg font-mono font-extrabold mt-0.5 ${ui.emeraldText}`}
                    >
                      {roiResults.annualCo2Tons.toLocaleString()} tCO2e / yr
                    </p>
                  </div>
                </div>

                {/* 15-Year Cumulative Cash Flow Breakeven Bar Visual */}
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="font-bold">
                      15-Year Cumulative Net Cash Flow Trajectory
                    </span>
                    <span className={`font-mono ${ui.muted}`}>
                      Yr 15 Net: +$
                      {Math.max(
                        0,
                        roiResults.cashflowBars[14].cumulative
                      ).toLocaleString()}
                    </span>
                  </div>

                  <div
                    className={`p-3 rounded-xl border ${
                      isDark
                        ? 'bg-[#070C0B] border-[#182924]'
                        : 'bg-[#F8FAFC] border-[#CBD5E1]'
                    }`}
                  >
                    <div className="h-32 flex items-end gap-1.5 pt-4">
                      {roiResults.cashflowBars.map((bar) => {
                        const maxAbs = Math.max(
                          roiResults.netCapex,
                          Math.abs(roiResults.cashflowBars[14].cumulative),
                          1
                        );
                        const heightPct = Math.max(
                          10,
                          Math.min(
                            100,
                            (Math.abs(bar.cumulative) / maxAbs) * 100
                          )
                        );
                        const isPositive = bar.cumulative >= 0;
                        return (
                          <div
                            key={bar.yr}
                            className="flex-1 flex flex-col items-center justify-end h-full gap-1"
                            title={`Year ${bar.yr}: ${
                              isPositive ? '+' : '-'
                            }$${Math.abs(bar.cumulative).toLocaleString()}`}
                          >
                            <div
                              className={`w-full rounded-t-md transition-all ${
                                isPositive ? 'bg-[#10B981]' : 'bg-[#F59E0B]/75'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                            <span className="text-[9px] font-mono text-slate-400">
                              Y{bar.yr}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ====================================================================
            MODULE 4 — 24/7 HOURLY CARBON-FREE ENERGY (CFE) & ESG TELEMETRY
           ==================================================================== */}
        {activeTab === 'carbon' && (
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Left 7 Columns: 24-Hour CFE Hourly Matching Breakdown */}
            <div
              className={`xl:col-span-7 rounded-2xl border p-4 space-y-4 ${ui.card}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Leaf className={`w-4 h-4 ${ui.emeraldText}`} />
                  <div>
                    <h2 className="text-sm sm:text-base font-bold">
                      24/7 Hourly Carbon-Free Energy (CFE) Matching Telemetry
                    </h2>
                    <p className={`text-xs ${ui.muted}`}>
                      Granular hourly source attribution across Solar, Wind,
                      Megapack Discharge &amp; Grid Residual
                    </p>
                  </div>
                </div>

                <span className="px-3 py-1 rounded-full text-xs font-mono font-extrabold bg-[#10B981]/15 text-[#10B981]">
                  {cfeSummary.avgCfe}% 24/7 CFE Score
                </span>
              </div>

              {/* 4 Source Share Breakdown Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <span className={`text-[10px] uppercase ${ui.muted}`}>
                    Solar PV Direct
                  </span>
                  <p
                    className={`text-lg font-mono font-extrabold mt-0.5 ${ui.amberText}`}
                  >
                    {cfeSummary.solarSharePct}%
                  </p>
                </div>
                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <span className={`text-[10px] uppercase ${ui.muted}`}>
                    Wind Farm Direct
                  </span>
                  <p
                    className={`text-lg font-mono font-extrabold mt-0.5 ${ui.cyanText}`}
                  >
                    {cfeSummary.windSharePct}%
                  </p>
                </div>
                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <span className={`text-[10px] uppercase ${ui.muted}`}>
                    Battery Discharge
                  </span>
                  <p
                    className={`text-lg font-mono font-extrabold mt-0.5 ${ui.emeraldText}`}
                  >
                    {cfeSummary.bessSharePct}%
                  </p>
                </div>
                <div className={`p-3 rounded-xl border ${ui.subCard}`}>
                  <span className={`text-[10px] uppercase ${ui.muted}`}>
                    Grid Residual
                  </span>
                  <p className="text-lg font-mono font-extrabold mt-0.5">
                    {cfeSummary.gridResidualPct}%
                  </p>
                </div>
              </div>

              {/* 24-Hour Stacked Hourly Carbon-Free Matching Bar Chart */}
              <div
                className={`p-3.5 rounded-xl border space-y-2 ${
                  isDark
                    ? 'bg-[#070C0B] border-[#182924]'
                    : 'bg-[#F8FAFC] border-[#CBD5E1]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="font-bold">
                    24-Hour Hourly Energy Attribution Stack
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                      Solar
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
                      Wind
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                      BESS
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-slate-500" />
                      Grid
                    </span>
                  </div>
                </div>

                <div className="h-40 flex items-end gap-1 pt-2">
                  {autobidder24hSeries.map((row) => {
                    const bessClean = Math.max(0, -row.bessDispatch);
                    const totalStack =
                      row.solar + row.wind + bessClean + row.gridResidual;
                    const sPct = (row.solar / Math.max(1, totalStack)) * 100;
                    const wPct = (row.wind / Math.max(1, totalStack)) * 100;
                    const bPct = (bessClean / Math.max(1, totalStack)) * 100;
                    const gPct =
                      (row.gridResidual / Math.max(1, totalStack)) * 100;

                    return (
                      <div
                        key={row.hour}
                        className="flex-1 h-full flex flex-col justify-end items-center gap-1"
                        title={`${row.label} — Solar ${row.solar}MW, Wind ${row.wind}MW, BESS ${bessClean}MW, Grid ${row.gridResidual}MW`}
                      >
                        <div className="w-full h-full flex flex-col justify-end rounded-t-sm overflow-hidden">
                          <div
                            style={{ height: `${gPct}%` }}
                            className="bg-slate-600/75 w-full"
                          />
                          <div
                            style={{ height: `${bPct}%` }}
                            className="bg-[#10B981] w-full"
                          />
                          <div
                            style={{ height: `${wPct}%` }}
                            className="bg-[#38BDF8] w-full"
                          />
                          <div
                            style={{ height: `${sPct}%` }}
                            className="bg-[#F59E0B] w-full"
                          />
                        </div>
                        {row.hour % 4 === 0 ? (
                          <span className="text-[9px] font-mono text-slate-400">
                            {String(row.hour).padStart(2, '0')}
                          </span>
                        ) : (
                          <span className="text-[9px] opacity-0">0</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right 5 Columns: Scope 2 Emissions Tracker & Downloadable ESG Executive Summary */}
            <div className="xl:col-span-5 space-y-4">
              <div className={`rounded-2xl border p-4 space-y-3.5 ${ui.card}`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm sm:text-base font-bold">
                    Scope 2 Emissions &amp; ESG Executive Brief
                  </h3>
                  <ShieldCheck className={`w-4 h-4 ${ui.emeraldText}`} />
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className={`p-2.5 rounded-xl border ${ui.subCard}`}>
                    <span className={`block text-[10px] ${ui.muted}`}>
                      Location-Based
                    </span>
                    <strong className="font-mono text-sm">
                      {cfeSummary.locationBasedTons.toLocaleString()} t
                    </strong>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${ui.subCard}`}>
                    <span className={`block text-[10px] ${ui.muted}`}>
                      24/7 Residual
                    </span>
                    <strong className={`font-mono text-sm ${ui.amberText}`}>
                      {cfeSummary.marketMatchedTons.toLocaleString()} t
                    </strong>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${ui.subCard}`}>
                    <span className={`block text-[10px] ${ui.muted}`}>
                      CO2e Avoided
                    </span>
                    <strong className={`font-mono text-sm ${ui.emeraldText}`}>
                      -{cfeSummary.avoidedTons.toLocaleString()} t
                    </strong>
                  </div>
                </div>

                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-2 ${ui.subCard}`}
                >
                  <p className="font-bold">
                    Watershed-Grade Granular Audit Ledger
                  </p>
                  <p className={`text-[11px] leading-relaxed ${ui.muted}`}>
                    Mojave AI Campus Microgrid achieved{' '}
                    <strong className={ui.emeraldText}>
                      {cfeSummary.avgCfe}% hourly carbon-free matching
                    </strong>{' '}
                    using time-stamped I-REC / WREGIS certificates paired with
                    Megapack evening discharge, avoiding{' '}
                    <strong>
                      {cfeSummary.avoidedTons.toLocaleString()} metric tons
                      CO2e
                    </strong>{' '}
                    in Scope 2 emissions.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCopyReport}
                    className="flex-1 py-2.5 px-3.5 rounded-xl font-bold text-xs bg-gradient-to-r from-[#10B981] to-[#38BDF8] text-slate-950 flex items-center justify-center gap-1.5 hover:opacity-95"
                  >
                    <Check className="w-4 h-4" />
                    <span>Copy ESG Executive Summary</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadReport}
                    className={`py-2.5 px-3.5 rounded-xl border font-semibold text-xs flex items-center justify-center gap-1.5 ${ui.subCard} ${ui.hover}`}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                    <span>Download (.txt)</span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* ======================================================================
          AI DISPATCH LOG & EXECUTIVE BRIEF MODAL
         ====================================================================== */}
      {dispatchLogOpen && (
        <div
          onClick={() => setDispatchLogOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xl rounded-2xl border p-6 shadow-2xl space-y-4 ${ui.card}`}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-emerald-900/30">
              <div>
                <span
                  className={`text-[10px] font-mono uppercase ${ui.emeraldText}`}
                >
                  GridPulse OS • Autonomous Autobidder &amp; SCADA Log
                </span>
                <h2 className="text-lg font-bold mt-0.5">
                  Mojave AI Campus Microgrid — Real-Time Dispatch Brief
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDispatchLogOpen(false)}
                className={`p-1.5 rounded-lg ${ui.hover}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className={`p-4 rounded-xl border space-y-2.5 text-xs ${ui.subCard}`}
            >
              <p className="leading-relaxed">{liveTelemetry.summary}</p>
              <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                <div className={`p-2 rounded-lg border ${ui.card}`}>
                  <span className={`block text-[9px] ${ui.muted}`}>
                    CLEAN GENERATION
                  </span>
                  <strong className={ui.emeraldText}>
                    {liveTelemetry.totalCleanMw} MW (
                    {liveTelemetry.renewableMixPct}%)
                  </strong>
                </div>
                <div className={`p-2 rounded-lg border ${ui.card}`}>
                  <span className={`block text-[9px] ${ui.muted}`}>
                    ARBITRAGE EARNED TODAY
                  </span>
                  <strong className={ui.cyanText}>
                    +${liveTelemetry.earnedToday.toLocaleString()}
                  </strong>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleCopyReport}
                className="flex-1 py-2.5 px-4 rounded-xl font-bold text-xs bg-gradient-to-r from-[#10B981] to-[#38BDF8] text-slate-950 flex items-center justify-center gap-1.5 hover:opacity-95"
              >
                <Check className="w-4 h-4" />
                <span>Copy AI Dispatch Log</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadReport}
                className={`py-2.5 px-4 rounded-xl border font-semibold text-xs flex items-center justify-center gap-1.5 ${ui.subCard} ${ui.hover}`}
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>Download Log (.txt)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================
          CONTROL ROOM TOUR MODAL
         ====================================================================== */}
      {guideOpen && (
        <div
          onClick={() => setGuideOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl space-y-4 ${ui.card}`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-emerald-900/30">
              <h2 className="text-base font-bold">
                GridPulse OS — Control Room Guide
              </h2>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className={`p-1.5 rounded-lg ${ui.hover}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ul className="space-y-2.5 text-xs leading-relaxed">
              <li>
                <strong className={ui.emeraldText}>
                  01. Live Microgrid Dispatch:
                </strong>{' '}
                Watch luminous directional power flows between Solar PV, Wind
                Turbines, AI Energy Router, Megapack LFP Storage, Campus Load,
                and the 230 kV Utility Grid across 4 scenarios or 24h auto-cycle.
              </li>
              <li>
                <strong className={ui.cyanText}>
                  02. Autobidder &amp; Tariff Curve:
                </strong>{' '}
                Inspect 24-hour generation, load, and CAISO spot prices with
                hover crosshairs, and switch AI dispatch strategies.
              </li>
              <li>
                <strong className={ui.amberText}>
                  03. Commercial Solar + BESS ROI:
                </strong>{' '}
                Calculate CapEx net of 30% Federal ITC, annual savings, payback
                years, 15-year IRR, and metric tons of CO2e avoided.
              </li>
              <li>
                <strong className={ui.roseText}>
                  04. Scope 2 Carbon &amp; ESG:
                </strong>{' '}
                Review 24/7 hourly carbon-free matching and export a downloadable
                ESG Executive Summary.
              </li>
            </ul>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#10B981] text-slate-950"
              >
                Enter Control Room
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}