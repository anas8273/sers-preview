import React from "react";
import { RotateCw, RotateCcw, Layers, Scissors, Printer } from "lucide-react";
import type { Sers3dCatalogModel } from "@shared/v8-s15-3d-lab-contracts";

export interface Sers3dFallbackProps {
  model: Sers3dCatalogModel;
  tier: "tier1_interactive_svg" | "tier0_static_print";
  selectedHotspotId: string | null;
  onSelectHotspot: (hotspotId: string) => void;
  explodeFactor: number; // 0..1
  crossSection: boolean;
  projectorMode: boolean;
  turntableStep: number; // 0..11
  onTurntableStepChange: (step: number) => void;
}

function clampStep(step: number): number {
  const n = Math.round(Number.isFinite(step) ? step : 0);
  return ((n % 12) + 12) % 12;
}

interface DiagramContext {
  explode: number;
  crossSection: boolean;
  monochrome: boolean;
  yawSin: number;
  yawCos: number;
}

function renderModelSvgArtwork(modelId: string, ctx: DiagramContext): React.ReactNode {
  const { explode, crossSection, monochrome, yawSin, yawCos } = ctx;
  const shiftX = yawSin * 18;
  const scaleX = 0.84 + Math.abs(yawCos) * 0.16;
  const exp = explode * 26;

  const strokePrimary = monochrome ? "#000000" : "#1E293B";
  const strokeMuted = monochrome ? "#333333" : "#64748B";
  const fillBg = monochrome ? "#FFFFFF" : "none";

  switch (modelId) {
    case "cell-biology":
      return (
        <g transform={`translate(250, 175) scale(${scaleX.toFixed(3)}, 1) translate(-250, -175)`}>
          {/* Hexagonal Cell Wall */}
          <g transform={`translate(${(-shiftX * 0.4).toFixed(1)}, ${(exp * 0.45).toFixed(1)})`}>
            <polygon
              points="135,55 365,55 428,175 365,295 135,295 72,175"
              fill={monochrome ? "#FFFFFF" : "#ECFDF5"}
              stroke={monochrome ? "#000000" : "#059669"}
              strokeWidth={monochrome ? 4 : 6}
            />
            <polygon
              points="148,70 352,70 408,175 352,280 148,280 92,175"
              fill={monochrome ? "#F8FAFC" : "#D1FAE5"}
              fillOpacity={monochrome ? 1 : 0.65}
              stroke={monochrome ? "#000000" : "#10B981"}
              strokeWidth={2.5}
              strokeDasharray={crossSection ? "8 5" : undefined}
            />
          </g>
          {/* Central Vacuole */}
          <ellipse
            cx={308 + shiftX * 0.35 + exp * 0.7}
            cy={192 + exp * 0.25}
            rx={62}
            ry={44}
            fill={monochrome ? "#FFFFFF" : "#BAE6FD"}
            fillOpacity={monochrome ? 1 : 0.78}
            stroke={monochrome ? "#000000" : "#0284C7"}
            strokeWidth={2.5}
          />
          {/* Nucleus + Nucleolus */}
          <g transform={`translate(${(shiftX * 0.6 - exp * 0.65).toFixed(1)}, ${(-exp * 0.55).toFixed(1)})`}>
            <circle
              cx={218}
              cy={158}
              r={46}
              fill={monochrome ? "#FFFFFF" : "#DDD6FE"}
              stroke={monochrome ? "#000000" : "#6D28D9"}
              strokeWidth={3.5}
            />
            <circle
              cx={218}
              cy={158}
              r={18}
              fill={monochrome ? "#000000" : "#5B21B6"}
            />
            {crossSection && (
              <path
                d="M172,158 L264,158 M218,112 L218,204"
                stroke={monochrome ? "#000000" : "#4C1D95"}
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            )}
          </g>
          {/* Chloroplasts */}
          <g transform={`translate(${(-exp * 0.85).toFixed(1)}, ${(-exp * 0.45).toFixed(1)})`}>
            <ellipse
              cx={152 + shiftX * 0.4}
              cy={122}
              rx={28}
              ry={14}
              transform="rotate(-18 152 122)"
              fill={monochrome ? "#FFFFFF" : "#22C55E"}
              stroke={strokePrimary}
              strokeWidth={2}
            />
            <ellipse
              cx={162 + shiftX * 0.3}
              cy={232}
              rx={26}
              ry={13}
              transform="rotate(22 162 232)"
              fill={monochrome ? "#FFFFFF" : "#16A34A"}
              stroke={strokePrimary}
              strokeWidth={2}
            />
          </g>
          {/* Mitochondria */}
          <g transform={`translate(${(exp * 0.85).toFixed(1)}, ${(exp * 0.4).toFixed(1)})`}>
            <rect
              x={318 + shiftX * 0.5}
              y={104}
              width={48}
              height={22}
              rx={11}
              fill={monochrome ? "#FFFFFF" : "#FB923C"}
              stroke={strokePrimary}
              strokeWidth={2.2}
            />
            <path
              d={`M${326 + shiftX * 0.5},115 q6,-6 12,0 t12,0 t12,0`}
              fill="none"
              stroke={strokePrimary}
              strokeWidth={1.8}
            />
          </g>
        </g>
      );

    case "human-heart":
      return (
        <g transform={`translate(250, 175) scale(${scaleX.toFixed(3)}, 1) translate(-250, -175)`}>
          {/* Aortic Arch */}
          <g transform={`translate(${(shiftX * 0.4).toFixed(1)}, ${(-exp * 0.85).toFixed(1)})`}>
            <path
              d="M258,136 C258,66 204,54 200,110 L200,152"
              fill="none"
              stroke={monochrome ? "#000000" : "#DC2626"}
              strokeWidth={22}
              strokeLinecap="round"
            />
            <line x1={218} y1={50} x2={218} y2={76} stroke={monochrome ? "#000000" : "#DC2626"} strokeWidth={8} />
            <line x1={236} y1={46} x2={236} y2={72} stroke={monochrome ? "#000000" : "#DC2626"} strokeWidth={8} />
            <line x1={254} y1={52} x2={254} y2={78} stroke={monochrome ? "#000000" : "#DC2626"} strokeWidth={8} />
          </g>
          {/* Superior Vena Cava & Pulmonary Artery */}
          <g transform={`translate(${(-exp * 0.7).toFixed(1)}, ${(-exp * 0.45).toFixed(1)})`}>
            <rect
              x={160 + shiftX * 0.3}
              y={74}
              width={22}
              height={80}
              rx={8}
              fill={monochrome ? "#FFFFFF" : "#2563EB"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
            <path
              d="M214,148 C222,110 270,104 318,118"
              fill="none"
              stroke={monochrome ? "#000000" : "#1D4ED8"}
              strokeWidth={16}
              strokeLinecap="round"
            />
          </g>
          {/* Right Atrium & Right Ventricle (Deoxygenated side) */}
          <g transform={`translate(${(-exp * 0.55).toFixed(1)}, ${(exp * 0.2).toFixed(1)})`}>
            <ellipse
              cx={194 + shiftX * 0.3}
              cy={162}
              rx={42}
              ry={34}
              fill={monochrome ? "#FFFFFF" : "#60A5FA"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <path
              d={`M166,184 C162,248 212,286 244,296 L244,184 Z`}
              fill={monochrome ? "#F1F5F9" : "#991B1B"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
          </g>
          {/* Left Atrium & Left Ventricle (Oxygenated thick wall) */}
          <g transform={`translate(${(exp * 0.55).toFixed(1)}, ${(exp * 0.25).toFixed(1)})`}>
            <ellipse
              cx={296 + shiftX * 0.3}
              cy={162}
              rx={38}
              ry={32}
              fill={monochrome ? "#FFFFFF" : "#F87171"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <path
              d="M248,184 L328,184 C332,250 286,294 248,300 Z"
              fill={monochrome ? "#FFFFFF" : "#DC2626"}
              stroke={strokePrimary}
              strokeWidth={4}
            />
          </g>
          {/* Septum & Valves (highlighted on cross-section) */}
          <line
            x1={246}
            y1={174}
            x2={246}
            y2={296}
            stroke={monochrome ? "#000000" : "#FDE68A"}
            strokeWidth={crossSection ? 6 : 3}
            strokeDasharray={crossSection ? undefined : "5 4"}
          />
          <circle cx={216} cy={184} r={7} fill={monochrome ? "#000000" : "#F59E0B"} />
          <circle cx={278} cy={184} r={7} fill={monochrome ? "#000000" : "#F59E0B"} />
        </g>
      );

    case "solar-system":
      return (
        <g>
          {/* Orbital ellipses */}
          {[95, 145, 200, 265, 330].map((rx, idx) => (
            <ellipse
              key={rx}
              cx={118}
              cy={175 + (idx - 2) * exp * 0.55}
              rx={rx}
              ry={rx * (0.28 + Math.abs(yawCos) * 0.12)}
              fill="none"
              stroke={strokeMuted}
              strokeWidth={1.6}
              strokeDasharray="6 4"
            />
          ))}
          {/* Sun */}
          <circle
            cx={118}
            cy={175}
            r={34}
            fill={monochrome ? "#FFFFFF" : "#F59E0B"}
            stroke={monochrome ? "#000000" : "#D97706"}
            strokeWidth={3.5}
          />
          <circle
            cx={118}
            cy={175}
            r={43}
            fill="none"
            stroke={monochrome ? "#000000" : "#FDE047"}
            strokeWidth={2}
            strokeDasharray="4 4"
          />
          {/* Earth */}
          <circle
            cx={228 + shiftX * 0.4}
            cy={172 - exp * 0.35}
            r={14}
            fill={monochrome ? "#FFFFFF" : "#2563EB"}
            stroke={strokePrimary}
            strokeWidth={2.5}
          />
          <circle cx={248 + shiftX * 0.4} cy={160 - exp * 0.35} r={4} fill={strokeMuted} />
          {/* Jupiter */}
          <circle
            cx={326 + shiftX * 0.6}
            cy={188 + exp * 0.3}
            r={24}
            fill={monochrome ? "#FFFFFF" : "#D97706"}
            stroke={strokePrimary}
            strokeWidth={2.5}
          />
          <line
            x1={304 + shiftX * 0.6}
            y1={188 + exp * 0.3}
            x2={348 + shiftX * 0.6}
            y2={188 + exp * 0.3}
            stroke={monochrome ? "#000000" : "#FEF3C7"}
            strokeWidth={3}
          />
          {/* Saturn + Rings */}
          <g transform={`translate(${(418 + shiftX * 0.7).toFixed(1)}, ${(148 - exp * 0.55).toFixed(1)})`}>
            <ellipse
              cx={0}
              cy={0}
              rx={38}
              ry={12}
              transform="rotate(-18)"
              fill="none"
              stroke={monochrome ? "#000000" : "#CA8A04"}
              strokeWidth={4}
            />
            <circle
              cx={0}
              cy={0}
              r={19}
              fill={monochrome ? "#FFFFFF" : "#FCD34D"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
          </g>
        </g>
      );

    case "carbon-molecule":
      return (
        <g transform={`translate(250, 175) scale(${scaleX.toFixed(3)}, 1) translate(-250, -175)`}>
          {/* Electron orbital shells */}
          <circle
            cx={250}
            cy={175}
            r={62}
            fill="none"
            stroke={monochrome ? "#000000" : "#10B981"}
            strokeWidth={1.8}
            strokeDasharray="6 4"
          />
          <ellipse
            cx={250}
            cy={175}
            rx={136}
            ry={78}
            transform={`rotate(${(yawSin * 35).toFixed(1)} 250 175)`}
            fill="none"
            stroke={monochrome ? "#000000" : "#059669"}
            strokeWidth={1.8}
            strokeDasharray="5 5"
          />
          {/* 4 Tetrahedral Bonds + Hydrogens */}
          {[
            { dx: 0, dy: -102 },
            { dx: -104, dy: 64 },
            { dx: 104, dy: 64 },
            { dx: 82, dy: -56 },
          ].map((vec, i) => {
            const hx = 250 + vec.dx * (1 + explode * 0.25) + shiftX * (i % 2 === 0 ? 0.4 : -0.4);
            const hy = 175 + vec.dy * (1 + explode * 0.25);
            return (
              <g key={i}>
                <line
                  x1={250}
                  y1={175}
                  x2={hx}
                  y2={hy}
                  stroke={monochrome ? "#000000" : "#64748B"}
                  strokeWidth={6}
                />
                <circle
                  cx={(250 + hx) / 2}
                  cy={(175 + hy) / 2}
                  r={7}
                  fill={monochrome ? "#000000" : "#F59E0B"}
                />
                <circle
                  cx={hx}
                  cy={hy}
                  r={22}
                  fill={monochrome ? "#FFFFFF" : "#38BDF8"}
                  stroke={strokePrimary}
                  strokeWidth={2.5}
                />
                <text
                  x={hx}
                  y={hy + 5}
                  textAnchor="middle"
                  fontSize={14}
                  fontWeight={700}
                  fill={monochrome ? "#000000" : "#FFFFFF"}
                >
                  H
                </text>
              </g>
            );
          })}
          {/* Central Carbon Nucleus */}
          <circle
            cx={250}
            cy={175}
            r={30}
            fill={monochrome ? "#FFFFFF" : "#334155"}
            stroke={strokePrimary}
            strokeWidth={3.5}
          />
          <text
            x={250}
            y={181}
            textAnchor="middle"
            fontSize={18}
            fontWeight={800}
            fill={monochrome ? "#000000" : "#FFFFFF"}
          >
            C
          </text>
        </g>
      );

    case "volcano-layers":
      return (
        <g>
          {/* Mantle & Crust Strata */}
          <rect
            x={64}
            y={268 + exp * 0.65}
            width={372}
            height={38}
            rx={6}
            fill={monochrome ? "#FFFFFF" : "#B91C1C"}
            stroke={strokePrimary}
            strokeWidth={2.5}
          />
          <rect
            x={72}
            y={236 + exp * 0.3}
            width={356}
            height={32}
            rx={4}
            fill={monochrome ? "#F1F5F9" : "#78716C"}
            stroke={strokePrimary}
            strokeWidth={2.5}
          />
          {/* Volcanic Cone */}
          <polygon
            points={`112,236 218,92 282,92 388,236`}
            fill={monochrome ? "#FFFFFF" : "#57534E"}
            stroke={strokePrimary}
            strokeWidth={3.5}
          />
          {/* Cutaway Internal Magma Chamber & Conduit */}
          <g opacity={crossSection ? 1 : 0.88}>
            <ellipse
              cx={250 + shiftX * 0.25}
              cy={264}
              rx={78}
              ry={30}
              fill={monochrome ? "#FFFFFF" : "#EA580C"}
              stroke={monochrome ? "#000000" : "#FDBA74"}
              strokeWidth={3}
            />
            <polygon
              points={`${234 + shiftX * 0.2},246 ${242 + shiftX * 0.2},92 ${258 + shiftX * 0.2},92 ${266 + shiftX * 0.2},246`}
              fill={monochrome ? "#000000" : "#F97316"}
            />
            <line
              x1={258 + shiftX * 0.2}
              y1={165}
              x2={316 + shiftX * 0.2}
              y2={140}
              stroke={monochrome ? "#000000" : "#F97316"}
              strokeWidth={8}
              strokeLinecap="round"
            />
          </g>
          {/* Plume / Ash Cloud */}
          <g transform={`translate(0, ${(-exp * 0.7).toFixed(1)})`}>
            <circle cx={250} cy={68} r={18} fill={monochrome ? "#FFFFFF" : "#E7E5E4"} stroke={strokeMuted} strokeWidth={2} />
            <circle cx={274} cy={52} r={22} fill={monochrome ? "#FFFFFF" : "#D6D3D1"} stroke={strokeMuted} strokeWidth={2} />
            <circle cx={228} cy={54} r={16} fill={monochrome ? "#FFFFFF" : "#D6D3D1"} stroke={strokeMuted} strokeWidth={2} />
          </g>
        </g>
      );

    case "geometric-solids":
      return (
        <g>
          {/* Coordinate Axes */}
          <line x1={90} y1={288} x2={410} y2={288} stroke={strokeMuted} strokeWidth={1.8} strokeDasharray="5 4" />
          <line x1={250} y1={46} x2={250} y2={304} stroke={strokeMuted} strokeWidth={1.8} strokeDasharray="5 4" />
          {/* Cube */}
          <g transform={`translate(${(-exp * 0.7 + shiftX * 0.3).toFixed(1)}, ${(-exp * 0.25).toFixed(1)})`}>
            <rect
              x={94}
              y={128}
              width={74}
              height={74}
              fill={monochrome ? "#FFFFFF" : "#4F46E5"}
              fillOpacity={monochrome ? 1 : 0.85}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <polygon
              points="94,128 118,108 192,108 168,128"
              fill={monochrome ? "#F1F5F9" : "#818CF8"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
            <polygon
              points="168,128 192,108 192,182 168,202"
              fill={monochrome ? "#E2E8F0" : "#3730A3"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
          </g>
          {/* Square Pyramid */}
          <g transform={`translate(0, ${(-exp * 0.65).toFixed(1)})`}>
            <polygon
              points="250,62 204,162 296,162"
              fill={monochrome ? "#FFFFFF" : "#D97706"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <line
              x1={250}
              y1={62}
              x2={250}
              y2={162}
              stroke={strokePrimary}
              strokeWidth={2}
              strokeDasharray="4 4"
            />
          </g>
          {/* Cylinder */}
          <g transform={`translate(${(exp * 0.7 - shiftX * 0.3).toFixed(1)}, ${(-exp * 0.2).toFixed(1)})`}>
            <rect
              x={338}
              y={126}
              width={68}
              height={84}
              fill={monochrome ? "#FFFFFF" : "#0891B2"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <ellipse
              cx={372}
              cy={126}
              rx={34}
              ry={11}
              fill={monochrome ? "#F1F5F9" : "#22D3EE"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
            <ellipse
              cx={372}
              cy={210}
              rx={34}
              ry={11}
              fill={monochrome ? "#FFFFFF" : "#0E7490"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
          </g>
          {/* Sphere */}
          <g transform={`translate(0, ${(exp * 0.55).toFixed(1)})`}>
            <circle
              cx={256}
              cy={254}
              r={40}
              fill={monochrome ? "#FFFFFF" : "#EC4899"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <ellipse
              cx={256}
              cy={254}
              rx={40}
              ry={13}
              fill="none"
              stroke={monochrome ? "#000000" : "#FCE7F3"}
              strokeWidth={2}
            />
          </g>
        </g>
      );

    case "electromagnet-circuit":
      return (
        <g>
          {/* Magnetic Field Lines */}
          <g transform={`translate(0, ${(-exp * 0.55).toFixed(1)})`}>
            <ellipse
              cx={268}
              cy={138}
              rx={136}
              ry={74}
              fill="none"
              stroke={monochrome ? "#000000" : "#06B6D4"}
              strokeWidth={2.2}
              strokeDasharray="8 5"
            />
            <ellipse
              cx={268}
              cy={138}
              rx={106}
              ry={52}
              fill="none"
              stroke={monochrome ? "#000000" : "#0891B2"}
              strokeWidth={2}
              strokeDasharray="6 4"
            />
          </g>
          {/* Iron Core + Copper Solenoid */}
          <g transform={`translate(${(shiftX * 0.35).toFixed(1)}, ${(-exp * 0.25).toFixed(1)})`}>
            <rect
              x={178}
              y={120}
              width={180}
              height={36}
              rx={8}
              fill={monochrome ? "#FFFFFF" : "#64748B"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
              <rect
                key={idx}
                x={196 + idx * 21}
                y={112}
                width={11}
                height={52}
                rx={5}
                fill={monochrome ? "#FFFFFF" : "#D97706"}
                stroke={strokePrimary}
                strokeWidth={2}
              />
            ))}
          </g>
          {/* Circuit Wires + Battery + Switch/Bulb */}
          <g transform={`translate(0, ${(exp * 0.55).toFixed(1)})`}>
            <path
              d="M196,164 L112,164 L112,248 L392,248 L392,164 L334,164"
              fill={fillBg}
              stroke={monochrome ? "#000000" : "#DC2626"}
              strokeWidth={4}
              strokeLinejoin="round"
            />
            {/* Battery Cell */}
            <rect
              x={92}
              y={224}
              width={84}
              height={42}
              rx={8}
              fill={monochrome ? "#FFFFFF" : "#059669"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
            <rect
              x={176}
              y={236}
              width={10}
              height={18}
              rx={3}
              fill={monochrome ? "#000000" : "#F59E0B"}
            />
            {/* Glowing Indicator Bulb */}
            <circle
              cx={392}
              cy={246}
              r={20}
              fill={monochrome ? "#FFFFFF" : "#22C55E"}
              stroke={strokePrimary}
              strokeWidth={3}
            />
          </g>
        </g>
      );

    case "respiratory-lungs":
    default:
      return (
        <g transform={`translate(250, 175) scale(${scaleX.toFixed(3)}, 1) translate(-250, -175)`}>
          {/* Trachea with Cartilage Rings */}
          <g transform={`translate(0, ${(-exp * 0.65).toFixed(1)})`}>
            <rect
              x={236}
              y={42}
              width={28}
              height={88}
              rx={8}
              fill={monochrome ? "#FFFFFF" : "#E2E8F0"}
              stroke={strokePrimary}
              strokeWidth={2.5}
            />
            {[56, 70, 84, 98, 112].map((y) => (
              <line key={y} x1={236} y1={y} x2={264} y2={y} stroke={strokePrimary} strokeWidth={2.5} />
            ))}
          </g>
          {/* Left & Right Lung Lobes */}
          <g transform={`translate(${(-exp * 0.55).toFixed(1)}, 0)`}>
            <path
              d="M236,126 C188,120 132,162 128,236 C126,266 164,274 218,256 C230,250 238,214 236,126 Z"
              fill={monochrome ? "#FFFFFF" : "#FB7185"}
              fillOpacity={monochrome ? 1 : crossSection ? 0.45 : 0.8}
              stroke={strokePrimary}
              strokeWidth={3}
            />
          </g>
          <g transform={`translate(${(exp * 0.55).toFixed(1)}, 0)`}>
            <path
              d="M264,126 C312,120 368,162 372,236 C374,266 336,274 282,256 C270,250 262,214 264,126 Z"
              fill={monochrome ? "#FFFFFF" : "#FB7185"}
              fillOpacity={monochrome ? 1 : crossSection ? 0.45 : 0.8}
              stroke={strokePrimary}
              strokeWidth={3}
            />
          </g>
          {/* Bronchial Tree & Alveoli */}
          <g stroke={monochrome ? "#000000" : "#1D4ED8"} strokeWidth={4} strokeLinecap="round">
            <line x1={250} y1={126} x2={194} y2={176} />
            <line x1={250} y1={126} x2={306} y2={176} />
            <line x1={194} y1={176} x2={166} y2={214} strokeWidth={2.5} />
            <line x1={306} y1={176} x2={334} y2={214} strokeWidth={2.5} />
          </g>
          {[
            [164, 218],
            [184, 224],
            [336, 218],
            [316, 224],
          ].map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r={9}
              fill={monochrome ? "#FFFFFF" : "#F472B6"}
              stroke={strokePrimary}
              strokeWidth={2}
            />
          ))}
          {/* Diaphragm */}
          <path
            d={`M126,${286 + exp * 0.6} Q250,${256 + exp * 0.6} 374,${286 + exp * 0.6}`}
            fill="none"
            stroke={monochrome ? "#000000" : "#9F1239"}
            strokeWidth={8}
            strokeLinecap="round"
          />
        </g>
      );
  }
}

export const Sers3dSvgFallback: React.FC<Sers3dFallbackProps> = ({
  model,
  tier,
  selectedHotspotId,
  onSelectHotspot,
  explodeFactor,
  crossSection,
  projectorMode,
  turntableStep,
  onTurntableStepChange,
}) => {
  const safeStep = clampStep(turntableStep);
  const angleDeg = safeStep * 30;
  const angleRad = (angleDeg * Math.PI) / 180;
  const yawSin = Math.sin(angleRad);
  const yawCos = Math.cos(angleRad);
  const clampedExplode = Math.max(0, Math.min(1, Number.isFinite(explodeFactor) ? explodeFactor : 0));

  const isPrintTier = tier === "tier0_static_print";
  const highContrast = isPrintTier || projectorMode;

  const containerClass = isPrintTier
    ? "bg-white text-black border-2 border-black rounded-2xl p-4 sm:p-5"
    : projectorMode
      ? "bg-white text-black border-2 border-slate-900 rounded-2xl p-4 sm:p-5"
      : "bg-gradient-to-br from-slate-50 via-emerald-50/40 to-amber-50/30 dark:from-slate-950 dark:via-emerald-950/30 dark:to-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5";

  return (
    <div
      dir="rtl"
      data-testid="sers-3d-svg-fallback"
      data-tier={tier}
      className={`w-full select-none transition-colors ${containerClass}`}
    >
      {/* Top Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h3
            className={
              projectorMode
                ? "text-[28px] leading-tight font-extrabold tracking-tight"
                : "text-base sm:text-lg font-bold"
            }
          >
            {model.titleAr}
          </h3>
          <p
            className={
              highContrast
                ? "text-sm font-semibold text-black/80 mt-0.5"
                : "text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5"
            }
          >
            {isPrintTier
              ? "وضع الطباعة عالية التباين (Tier 0 — جاهز للورقة الصفية والبروجيكتور)"
              : `مخطط تفاعلي ثنائي الأبعاد (Tier 1 SVG) — زاوية العرض ${angleDeg}°`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
          {clampedExplode > 0 && (
            <span
              className={
                highContrast
                  ? "inline-flex items-center gap-1 rounded-full border-2 border-black px-2.5 py-0.5 bg-white text-black"
                  : "inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 px-2.5 py-0.5"
              }
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              تفكيك {Math.round(clampedExplode * 100)}%
            </span>
          )}
          {crossSection && (
            <span
              className={
                highContrast
                  ? "inline-flex items-center gap-1 rounded-full border-2 border-black px-2.5 py-0.5 bg-white text-black"
                  : "inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 px-2.5 py-0.5"
              }
            >
              <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
              مقطع عرضي
            </span>
          )}
          {isPrintTier && (
            <span className="inline-flex items-center gap-1 rounded-full border-2 border-black px-2.5 py-0.5 bg-black text-white">
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              نسخة طباعة
            </span>
          )}
        </div>
      </div>

      {/* Main SVG Interactive Stage */}
      <div
        className={
          highContrast
            ? "relative w-full aspect-[16/10] min-h-[260px] rounded-xl border-2 border-black bg-white overflow-hidden"
            : "relative w-full aspect-[16/10] min-h-[260px] rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/85 dark:bg-slate-900/80 overflow-hidden"
        }
      >
        <svg
          viewBox="0 0 500 350"
          role="img"
          aria-label={`مخطط توضيحي لنموذج ${model.titleAr}`}
          className="w-full h-full block"
        >
          {/* Subtle grid backdrop in non-print mode */}
          {!isPrintTier && (
            <g opacity={0.18}>
              {[70, 140, 210, 280].map((y) => (
                <line key={y} x1={0} y1={y} x2={500} y2={y} stroke="#94A3B8" strokeWidth={1} />
              ))}
              {[100, 200, 300, 400].map((x) => (
                <line key={x} x1={x} y1={0} x2={x} y2={350} stroke="#94A3B8" strokeWidth={1} />
              ))}
            </g>
          )}

          {renderModelSvgArtwork(model.id, {
            explode: clampedExplode,
            crossSection,
            monochrome: isPrintTier,
            yawSin,
            yawCos,
          })}

          {crossSection && (
            <line
              x1={250}
              y1={24}
              x2={250}
              y2={326}
              stroke={isPrintTier ? "#000000" : "#059669"}
              strokeWidth={2}
              strokeDasharray="7 5"
            />
          )}
        </svg>

        {/* Interactive RTL Hotspot Pins */}
        <div className="pointer-events-none absolute inset-0">
          {model.hotspots.map((hotspot, index) => {
            const isSelected = selectedHotspotId === hotspot.id;
            const explodeShiftX = ((hotspot.svgPos.x - 50) / 50) * clampedExplode * 7;
            const explodeShiftY = ((hotspot.svgPos.y - 50) / 50) * clampedExplode * 7;
            const leftPct = Math.max(8, Math.min(92, hotspot.svgPos.x + explodeShiftX + yawSin * 3));
            const topPct = Math.max(10, Math.min(90, hotspot.svgPos.y + explodeShiftY));

            return (
              <button
                key={hotspot.id}
                type="button"
                onClick={() => onSelectHotspot(hotspot.id)}
                aria-pressed={isSelected}
                aria-label={`نقطة شرح: ${hotspot.labelAr}`}
                style={{
                  left: `${leftPct.toFixed(1)}%`,
                  top: `${topPct.toFixed(1)}%`,
                }}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1.5 rounded-full transition-transform focus:outline-none focus:ring-2 focus:ring-offset-2 ${
                  projectorMode ? "px-3.5 py-1.5 text-base font-extrabold" : "px-2.5 py-1 text-xs font-bold"
                } ${
                  isPrintTier
                    ? isSelected
                      ? "bg-black text-white border-2 border-black scale-105"
                      : "bg-white text-black border-2 border-black hover:bg-neutral-100"
                    : isSelected
                      ? "bg-emerald-700 text-white border-2 border-amber-300 shadow-lg scale-105 ring-emerald-500"
                      : "bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-600 shadow hover:scale-105"
                }`}
              >
                <span
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-extrabold shrink-0"
                  style={{
                    backgroundColor: isPrintTier ? "#000000" : hotspot.colorHex,
                    color: "#FFFFFF",
                  }}
                >
                  {index + 1}
                </span>
                <span className="whitespace-nowrap">{hotspot.labelAr}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tier 1: 12-Angle Turntable Controls (0°..330° in 30° increments) */}
      {!isPrintTier && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/70 px-3 py-2.5">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onTurntableStepChange(clampStep(safeStep - 1))}
              aria-label="تدوير 30 درجة لليمين"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onTurntableStepChange(clampStep(safeStep + 1))}
              aria-label="تدوير 30 درجة لليسار"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <label className="flex-1 min-w-[160px] flex flex-col gap-1">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>تدوير المنظور التفاعلي (12 زاوية)</span>
              <span className="font-mono">{angleDeg}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={11}
              step={1}
              value={safeStep}
              onChange={(e) => onTurntableStepChange(clampStep(Number(e.target.value)))}
              aria-label="شريط تدوير المنظور ثنائي الأبعاد"
              className="w-full accent-emerald-700 cursor-pointer"
            />
          </label>
        </div>
      )}

      {/* Tier 0: Structured High-Contrast Arabic Hotspot Legend for Print / Classroom Handouts */}
      {isPrintTier && (
        <div className="mt-4 border-t-2 border-black pt-3">
          <h4 className={projectorMode ? "text-xl font-extrabold mb-2" : "text-sm font-extrabold mb-2"}>
            مفتاح الأجزاء العلمية للطباعة الصفية
          </h4>
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {model.hotspots.map((hotspot, idx) => {
              const isSelected = selectedHotspotId === hotspot.id;
              return (
                <li key={hotspot.id}>
                  <button
                    type="button"
                    onClick={() => onSelectHotspot(hotspot.id)}
                    className={`w-full text-right rounded-xl border-2 border-black p-2.5 transition-colors ${
                      isSelected ? "bg-black text-white" : "bg-white text-black hover:bg-neutral-100"
                    }`}
                  >
                    <div className={projectorMode ? "text-lg font-extrabold" : "text-sm font-extrabold"}>
                      {idx + 1}. {hotspot.labelAr}
                    </div>
                    <p
                      className={
                        projectorMode
                          ? "text-base mt-1 leading-relaxed"
                          : "text-xs mt-1 leading-relaxed opacity-90"
                      }
                    >
                      {hotspot.descriptionAr}
                    </p>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
};

export default Sers3dSvgFallback;
